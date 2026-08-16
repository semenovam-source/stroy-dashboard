const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const ExcelJS = require("exceljs");
const { runInTransaction } = require("./db");

// Канонические поля таблицы работ и допустимые варианты названий колонок.
// Это позволяет грузить файлы с разными заголовками (Руководитель = Ответственный,
// Прогресс = Завершение, Задача/Работа = Работа и т.п.).
const FIELD_SYNONYMS = {
  stage: ["этап", "этап работ", "раздел"],
  work: ["работа", "задача/работа", "задача", "наименование работ", "наименование вида работ", "наименование"],
  responsible: ["ответственный", "руководитель", "исполнитель", "ответственное лицо", "прораб"],
  status: ["статус", "состояние"],
  plan_start: ["плановое начало", "план начало", "начало план", "плановая дата начала", "начало (план)"],
  plan_end: ["плановый конец", "план конец", "плановое окончание", "плановая дата окончания", "конец (план)", "окончание план"],
  fact_start: ["фактическое начало", "факт начало", "начало факт", "фактическая дата начала", "начало (факт)"],
  fact_end: ["фактический конец", "факт конец", "фактическое окончание", "фактическая дата окончания", "конец (факт)", "окончание факт"],
  completion: ["завершение", "прогресс", "готовность", "процент завершения", "% завершения"],
  budget_plan: ["бюджет план", "план бюджет", "бюджет (план)", "плановый бюджет", "бюджет, план"],
  budget_fact: ["бюджет факт", "факт бюджет", "бюджет (факт)", "фактический бюджет", "бюджет, факт"],
};

// поля, обязательные для распознавания таблицы
const REQUIRED_FIELDS = ["work", "status"];

function normalizeText(value) {
  return String(value ?? "").normalize("NFC").trim();
}

// ключ для сравнения заголовков: нижний регистр, без переносов/лишних пробелов/пунктуации
function normKey(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[\n\r]+/g, " ")
    .replace(/[.:]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const SYNONYM_TO_FIELD = {};
for (const [field, list] of Object.entries(FIELD_SYNONYMS)) {
  for (const alias of list) {
    SYNONYM_TO_FIELD[normKey(alias)] = field;
  }
}

function normalizeFileName(fileName) {
  const normalized = normalizeText(fileName);
  const decoded = Buffer.from(normalized, "latin1").toString("utf8");
  const hasCyrillic = /[А-Яа-яЁё]/.test(normalized);
  const decodedHasCyrillic = /[А-Яа-яЁё]/.test(decoded);

  if (!hasCyrillic && decodedHasCyrillic) {
    return normalizeText(decoded);
  }

  return normalized;
}

function getProjectName(fileName) {
  return normalizeText(path.basename(fileName, path.extname(fileName)));
}

function getFileHash(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function toIsoDate(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  if (typeof value === "number") {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const dateValue = new Date(excelEpoch + value * 24 * 60 * 60 * 1000);
    return dateValue.toISOString().slice(0, 10);
  }

  const text = normalizeText(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    return text.slice(0, 10);
  }
  // формат ДД.ММ.ГГГГ
  const dotted = text.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (dotted) {
    return `${dotted[3]}-${dotted[2]}-${dotted[1]}`;
  }

  return null;
}

// доля выполнения 0..1 (принимает 0.45, 1, 45, "45%", "100 %")
function parseCompletion(value) {
  if (value === null || value === undefined || value === "") {
    return 0;
  }
  let text = String(value).replace(",", ".").replace("%", "").trim();
  let n = Number(text);
  if (!Number.isFinite(n)) {
    return 0;
  }
  if (n > 1) {
    n = n / 100;
  }
  if (n < 0) n = 0;
  if (n > 1) n = 1;
  return n;
}

// неотрицательное целое из «грязного» значения ("1 200 руб." -> 1200)
function parseIntSafe(value) {
  if (value === null || value === undefined) {
    return 0;
  }
  const cleaned = String(value).replace(/[^\d-]/g, "");
  const n = Number.parseInt(cleaned, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function getOrCreateProject(db, projectName) {
  // сопоставление без учёта регистра: «ЖК люкс» подцепится к «ЖК Люкс»
  const target = projectName.toLowerCase();
  const existing = db
    .prepare("SELECT id, name FROM projects")
    .all()
    .find((project) => project.name.toLowerCase() === target);
  if (existing) {
    return existing.id;
  }
  db.prepare("INSERT INTO projects(name) VALUES (?)").run(projectName);
  return db.prepare("SELECT id FROM projects WHERE name = ?").get(projectName).id;
}

function getCellValue(cell) {
  const value = cell.value;

  if (value && typeof value === "object" && !(value instanceof Date)) {
    if (Object.hasOwn(value, "result")) {
      return value.result;
    }

    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }

    if (Object.hasOwn(value, "text")) {
      return value.text;
    }

    if (Object.hasOwn(value, "hyperlink")) {
      return value.text || value.hyperlink;
    }
  }

  return value;
}

// читаем весь лист целиком (все строки и колонки), чтобы не потерять данные
// при пустой первой колонке или строках-заголовках сверху
async function readWorkbookRows(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    return [];
  }

  const columnCount = Math.max(worksheet.columnCount, 1);
  const rows = [];
  for (let rowNumber = 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const values = [];
    for (let columnNumber = 1; columnNumber <= columnCount; columnNumber += 1) {
      values.push(getCellValue(row.getCell(columnNumber)));
    }
    rows.push(values);
  }

  return rows;
}

// ищем строку заголовков: та, где больше всего ячеек совпало с известными полями.
// строки выше (заголовки/комментарии) и пустые колонки при этом игнорируются.
function detectHeader(rows) {
  let best = { index: -1, score: 0, map: {} };
  const scanLimit = Math.min(rows.length, 15);
  for (let i = 0; i < scanLimit; i += 1) {
    const map = {};
    let score = 0;
    rows[i].forEach((cell, columnIndex) => {
      const field = SYNONYM_TO_FIELD[normKey(cell)];
      if (field && !(field in map)) {
        map[field] = columnIndex;
        score += 1;
      }
    });
    if (score > best.score) {
      best = { index: i, score, map };
    }
  }
  return best;
}

async function importXlsx(db, filePath, originalName) {
  const normalizedOriginalName = normalizeFileName(originalName);
  const ext = path.extname(originalName).toLowerCase();
  if (ext !== ".xlsx") {
    throw new Error(`${normalizedOriginalName}: можно загружать только XLSX-файлы.`);
  }

  const projectName = getProjectName(normalizedOriginalName);
  const fileName = normalizedOriginalName;
  const fileHash = getFileHash(filePath);

  const rows = await readWorkbookRows(filePath);
  if (rows.length === 0) {
    throw new Error(`${normalizedOriginalName}: файл пустой.`);
  }

  const header = detectHeader(rows);
  const missing = REQUIRED_FIELDS.filter((field) => header.map[field] === undefined);
  if (header.index < 0 || missing.length) {
    throw new Error(
      `${normalizedOriginalName}: не удалось распознать таблицу работ. ` +
        `Нужны колонки «Работа» и «Статус», а также даты и бюджет (план/факт). ` +
        `Проверьте, что в файле есть строка с заголовками.`
    );
  }

  const map = header.map;
  const hasStageColumn = map.stage !== undefined;
  const dataRows = rows.slice(header.index + 1);

  return runInTransaction(db, () => {
    const existing = db
      .prepare("SELECT id FROM source_files WHERE file_name = ?")
      .get(fileName);
    if (existing) {
      db.prepare("DELETE FROM source_files WHERE id = ?").run(existing.id);
    }

    const projectId = getOrCreateProject(db, projectName);
    const sourceResult = db
      .prepare(
        `
        INSERT INTO source_files(project_id, file_name, file_path, file_hash)
        VALUES (?, ?, ?, ?)
        `
      )
      .run(projectId, fileName, filePath, fileHash);
    const sourceFileId = Number(sourceResult.lastInsertRowid);

    const insertTask = db.prepare(`
      INSERT INTO project_tasks(
        project_id, source_file_id, excel_row_number,
        stage, work_name, responsible, status,
        planned_start, planned_end, actual_start, actual_end,
        completion, budget_plan, budget_fact
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const cellOf = (row, field) => (map[field] !== undefined ? row[map[field]] : null);

    let currentStage = "";
    let rowsCount = 0;

    dataRows.forEach((row, index) => {
      if (!row.some((value) => value !== null && value !== undefined && value !== "")) {
        return;
      }

      const rawWork = map.work !== undefined ? row[map.work] : null;
      const workRaw = rawWork === null || rawWork === undefined ? "" : String(rawWork);
      const workName = normalizeText(workRaw);
      if (!workName) {
        return; // строки без названия работы (итоги, разделители) пропускаем
      }

      let stage;
      if (hasStageColumn) {
        stage = normalizeText(cellOf(row, "stage"));
        if (stage) {
          currentStage = stage; // запоминаем для объединённых ячеек
        } else {
          stage = currentStage;
        }
      } else {
        // этапы заданы строками: строка без отступа = заголовок этапа (агрегат)
        const isStageHeader = !/^\s/.test(workRaw);
        if (isStageHeader) {
          currentStage = workName;
          return; // не грузим как отдельную задачу, чтобы не задвоить суммы
        }
        stage = currentStage;
      }

      insertTask.run(
        projectId,
        sourceFileId,
        header.index + index + 2,
        stage || "Без этапа",
        workName,
        normalizeText(cellOf(row, "responsible")),
        normalizeText(cellOf(row, "status")) || "Не начато",
        toIsoDate(cellOf(row, "plan_start")) || "",
        toIsoDate(cellOf(row, "plan_end")) || "",
        toIsoDate(cellOf(row, "fact_start")),
        toIsoDate(cellOf(row, "fact_end")),
        parseCompletion(cellOf(row, "completion")),
        parseIntSafe(cellOf(row, "budget_plan")),
        parseIntSafe(cellOf(row, "budget_fact"))
      );
      rowsCount += 1;
    });

    if (rowsCount === 0) {
      throw new Error(`${normalizedOriginalName}: в таблице не найдено ни одной строки с работами.`);
    }

    db.prepare("UPDATE source_files SET rows_count = ? WHERE id = ?").run(
      rowsCount,
      sourceFileId
    );

    return {
      project: projectName,
      file: fileName,
      rows: rowsCount,
      replaced: Boolean(existing),
    };
  });
}

module.exports = {
  importXlsx,
  detectHeader,
  FIELD_SYNONYMS,
};
