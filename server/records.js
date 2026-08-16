const { runInTransaction } = require("./db");

const ALLOWED_STATUS = ["Завершено", "В работе", "Не начато"];

function text(value) {
  return String(value ?? "").trim();
}

function isIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// проект: переиспользуем существующий без учёта регистра, иначе создаём
function getOrCreateProject(db, projectName) {
  const target = projectName.toLowerCase();
  const found = db
    .prepare("SELECT id, name FROM projects")
    .all()
    .find((p) => p.name.toLowerCase() === target);
  if (found) return found.id;
  db.prepare("INSERT INTO projects(name) VALUES (?)").run(projectName);
  return db.prepare("SELECT id FROM projects WHERE name = ?").get(projectName).id;
}

function getOrCreateManualSource(db, projectId, projectName) {
  const fileName = `Ручной ввод (${projectName})`;
  const existing = db.prepare("SELECT id FROM source_files WHERE file_name = ?").get(fileName);
  if (existing) return existing.id;
  const result = db
    .prepare(
      "INSERT INTO source_files(project_id, file_name, file_path, file_hash, rows_count) VALUES (?, ?, ?, ?, 0)"
    )
    .run(projectId, fileName, null, "manual");
  return Number(result.lastInsertRowid);
}

// ---------- Валидация одной строки работы (ЖК) ----------
function validateTaskRow(row) {
  const errors = {};
  if (!text(row.stage)) errors.stage = "Укажите этап";
  if (!text(row.work)) errors.work = "Укажите название работы";
  if (!text(row.status)) errors.status = "Выберите статус";
  else if (!ALLOWED_STATUS.includes(text(row.status))) errors.status = "Недопустимый статус";

  for (const field of ["planStart", "planEnd", "factStart", "factEnd"]) {
    const value = text(row[field]);
    if (value && !isIsoDate(value)) errors[field] = "Дата в формате ГГГГ-ММ-ДД";
  }
  if (!errors.planStart && !errors.planEnd && text(row.planStart) && text(row.planEnd) && text(row.planEnd) < text(row.planStart)) {
    errors.planEnd = "Плановый конец раньше начала";
  }
  if (!errors.factStart && !errors.factEnd && text(row.factStart) && text(row.factEnd) && text(row.factEnd) < text(row.factStart)) {
    errors.factEnd = "Фактический конец раньше начала";
  }
  if (text(row.factEnd) && !text(row.factStart)) {
    errors.factStart = "Есть фактический конец, но нет начала";
  }

  let completion = row.completion;
  if (completion !== "" && completion !== null && completion !== undefined) {
    const n = Number(completion);
    if (!Number.isFinite(n) || n < 0 || n > 100) errors.completion = "Прогресс от 0 до 100";
  }
  for (const field of ["budgetPlan", "budgetFact"]) {
    const value = row[field];
    if (value !== "" && value !== null && value !== undefined) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) errors[field] = "Число не меньше 0";
    }
  }
  // логические противоречия
  const compNum = Number(row.completion);
  if (text(row.status) === "Завершено" && Number.isFinite(compNum) && text(row.completion) !== "" && compNum < 100) {
    errors.completion = "Статус «Завершено» — прогресс должен быть 100%";
  }
  if (text(row.status) === "Не начато" && Number.isFinite(compNum) && compNum > 0) {
    errors.completion = "Статус «Не начато» — прогресс должен быть 0";
  }
  return errors;
}

function insertTaskRecords(db, payload) {
  const project = text(payload.project);
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  if (!project) {
    return { inserted: 0, errors: [{ index: -1, fields: { project: "Выберите проект" } }] };
  }
  if (!rows.length) {
    return { inserted: 0, errors: [{ index: -1, fields: { form: "Нет строк для сохранения" } }] };
  }

  return runInTransaction(db, () => {
    const projectId = getOrCreateProject(db, project);
    const sourceId = getOrCreateManualSource(db, projectId, project);
    let nextRow =
      (db
        .prepare("SELECT MAX(excel_row_number) AS m FROM project_tasks WHERE source_file_id = ?")
        .get(sourceId).m || 0) + 1;

    const insert = db.prepare(`
      INSERT INTO project_tasks(
        project_id, source_file_id, excel_row_number,
        stage, work_name, responsible, status,
        planned_start, planned_end, actual_start, actual_end,
        completion, budget_plan, budget_fact
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const result = { inserted: 0, errors: [] };
    rows.forEach((row, index) => {
      const errors = validateTaskRow(row);
      const duplicate = db
        .prepare("SELECT 1 FROM project_tasks WHERE project_id = ? AND stage = ? AND work_name = ?")
        .get(projectId, text(row.stage), text(row.work));
      if (duplicate && !errors.work) {
        errors.work = "Такая работа уже есть в этом проекте";
      }
      if (Object.keys(errors).length) {
        result.errors.push({ index, fields: errors });
        return;
      }
      insert.run(
        projectId,
        sourceId,
        nextRow,
        text(row.stage),
        text(row.work),
        text(row.responsible),
        text(row.status),
        text(row.planStart) || "",
        text(row.planEnd) || "",
        text(row.factStart) || null,
        text(row.factEnd) || null,
        row.completion === "" || row.completion == null ? 0 : Number(row.completion) / 100,
        row.budgetPlan === "" || row.budgetPlan == null ? 0 : Math.round(Number(row.budgetPlan)),
        row.budgetFact === "" || row.budgetFact == null ? 0 : Math.round(Number(row.budgetFact))
      );
      nextRow += 1;
      result.inserted += 1;
    });

    db.prepare(
      "UPDATE source_files SET rows_count = (SELECT COUNT(*) FROM project_tasks WHERE source_file_id = ?) WHERE id = ?"
    ).run(sourceId, sourceId);

    return result;
  });
}

// ---------- Подрядчики ----------
function getOrCreateContractor(db, name, inn) {
  const cleanName = text(name);
  const cleanInn = text(inn) || null;
  if (cleanInn) {
    const byInn = db.prepare("SELECT id FROM contractors WHERE inn = ?").get(cleanInn);
    if (byInn) return byInn.id;
  }
  const byName = db.prepare("SELECT id FROM contractors WHERE name = ?").get(cleanName);
  if (byName) return byName.id;
  const result = db
    .prepare("INSERT INTO contractors(name, inn) VALUES (?, ?)")
    .run(cleanName, cleanInn);
  const id = Number(result.lastInsertRowid);
  db.prepare("INSERT OR IGNORE INTO contractor_aliases(contractor_id, alias) VALUES (?, ?)").run(id, cleanName);
  return id;
}

function validateExpenseRow(row) {
  const errors = {};
  if (!text(row.description)) errors.description = "Укажите наименование";
  for (const field of ["qtyPlan", "qtyFact", "price", "amount"]) {
    const value = row[field];
    if (value !== "" && value !== null && value !== undefined) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) errors[field] = "Число не меньше 0";
    }
  }
  const amount = Number(row.amount);
  const qty = Number(row.qtyFact);
  const price = Number(row.price);
  const hasAmount = row.amount !== "" && row.amount != null;
  const hasQtyPrice = row.qtyFact !== "" && row.qtyFact != null && row.price !== "" && row.price != null;
  if (!hasAmount && !hasQtyPrice) {
    errors.amount = "Укажите сумму или кол-во и цену";
  }
  return errors;
}

function insertContractorRecords(db, payload) {
  const contractorName = text(payload.contractorName);
  const project = text(payload.project);
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const errorsHead = {};
  if (!contractorName) errorsHead.contractorName = "Укажите подрядчика";
  if (!project) errorsHead.project = "Выберите проект";
  if (Object.keys(errorsHead).length) {
    return { inserted: 0, errors: [{ index: -1, fields: errorsHead }] };
  }
  if (!rows.length) {
    return { inserted: 0, errors: [{ index: -1, fields: { form: "Нет строк для сохранения" } }] };
  }

  return runInTransaction(db, () => {
    const contractorId = getOrCreateContractor(db, contractorName, payload.inn);
    const projectId = getOrCreateProject(db, project);
    const docType = text(payload.docType) || "ручной ввод";
    const docNumber = text(payload.docNumber) || null;
    const period = text(payload.period) || "2026-01";
    const fileName = `Ручной ввод: ${contractorName} — ${project} — ${docNumber || period}`;

    // валидация всех строк до вставки документа
    const rowErrors = rows.map(validateExpenseRow);
    const validRows = rows.filter((_, i) => Object.keys(rowErrors[i]).length === 0);
    const result = { inserted: 0, errors: [] };
    rowErrors.forEach((errs, index) => {
      if (Object.keys(errs).length) result.errors.push({ index, fields: errs });
    });
    if (!validRows.length) {
      return result; // нечего сохранять
    }

    const existingDoc = db.prepare("SELECT id FROM contractor_documents WHERE source_file = ?").get(fileName);
    if (existingDoc) {
      db.prepare("DELETE FROM contractor_documents WHERE id = ?").run(existingDoc.id);
    }
    const docResult = db
      .prepare(
        `INSERT INTO contractor_documents(contractor_id, project_id, doc_type, doc_number, period, source_file, total_amount, status)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'ok')`
      )
      .run(contractorId, projectId, docType, docNumber, period, fileName);
    const docId = Number(docResult.lastInsertRowid);

    const insert = db.prepare(`
      INSERT INTO contractor_expenses(
        document_id, contractor_id, project_id, stage, category, line_no,
        description, unit, qty_plan, qty_fact, price, amount
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let total = 0;
    let lineNo = 1;
    rows.forEach((row, index) => {
      if (Object.keys(rowErrors[index]).length) return;
      const amount =
        row.amount !== "" && row.amount != null
          ? Math.round(Number(row.amount))
          : Math.round(Number(row.qtyFact || 0) * Number(row.price || 0));
      insert.run(
        docId,
        contractorId,
        projectId,
        text(row.stage) || null,
        text(row.category) || "работа",
        lineNo,
        text(row.description),
        text(row.unit) || null,
        row.qtyPlan === "" || row.qtyPlan == null ? null : Number(row.qtyPlan),
        row.qtyFact === "" || row.qtyFact == null ? null : Number(row.qtyFact),
        row.price === "" || row.price == null ? null : Number(row.price),
        amount
      );
      total += amount;
      lineNo += 1;
      result.inserted += 1;
    });

    db.prepare("UPDATE contractor_documents SET total_amount = ? WHERE id = ?").run(total, docId);
    return result;
  });
}

module.exports = { insertTaskRecords, insertContractorRecords };
