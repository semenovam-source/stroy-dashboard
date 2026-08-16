function buildFilters(query = {}) {
  const where = [];
  const params = [];

  if (query.project) {
    where.push("p.name = ?");
    params.push(query.project);
  }

  if (query.status) {
    where.push("t.status = ?");
    params.push(query.status);
  }

  return {
    whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "",
    params,
  };
}

function numberOrZero(value) {
  return Number(value ?? 0);
}

function getDashboard(db, query = {}) {
  const filters = buildFilters(query);
  const summary = db
    .prepare(
      `
      SELECT
        COUNT(DISTINCT t.project_id) AS projectsCount,
        COUNT(*) AS tasksCount,
        SUM(CASE WHEN t.status = 'Завершено' THEN 1 ELSE 0 END) AS completedCount,
        SUM(CASE WHEN t.status = 'В работе' THEN 1 ELSE 0 END) AS inProgressCount,
        SUM(CASE WHEN t.status = 'Не начато' THEN 1 ELSE 0 END) AS notStartedCount,
        SUM(CASE WHEN t.completion < 1 AND t.planned_end < DATE('now') THEN 1 ELSE 0 END) AS overdueActiveCount,
        SUM(CASE WHEN t.actual_end IS NOT NULL AND JULIANDAY(t.actual_end) > JULIANDAY(t.planned_end) THEN 1 ELSE 0 END) AS finishedLateCount,
        SUM(t.budget_plan) AS budgetPlan,
        SUM(t.budget_fact) AS budgetFact,
        AVG(t.completion) AS avgCompletion
      FROM project_tasks t
      JOIN projects p ON p.id = t.project_id
      ${filters.whereSql}
      `
    )
    .get(...filters.params);

  const statusCounts = db
    .prepare(
      `
      SELECT t.status AS name, COUNT(*) AS value
      FROM project_tasks t
      JOIN projects p ON p.id = t.project_id
      ${filters.whereSql}
      GROUP BY t.status
      ORDER BY
        CASE t.status
          WHEN 'Завершено' THEN 1
          WHEN 'В работе' THEN 2
          WHEN 'Не начато' THEN 3
          ELSE 4
        END
      `
    )
    .all(...filters.params);

  const budgetByProject = db
    .prepare(
      `
      SELECT
        p.name AS project,
        SUM(t.budget_plan) AS budgetPlan,
        SUM(t.budget_fact) AS budgetFact,
        SUM(t.budget_fact) - SUM(t.budget_plan) AS delta
      FROM project_tasks t
      JOIN projects p ON p.id = t.project_id
      ${filters.whereSql}
      GROUP BY p.name
      ORDER BY p.name
      `
    )
    .all(...filters.params);

  const progressByProject = db
    .prepare(
      `
      SELECT
        p.name AS project,
        ROUND(AVG(t.completion) * 100, 1) AS completionPercent,
        COUNT(*) AS tasksCount
      FROM project_tasks t
      JOIN projects p ON p.id = t.project_id
      ${filters.whereSql}
      GROUP BY p.name
      ORDER BY completionPercent DESC
      `
    )
    .all(...filters.params);

  const stageProgress = db
    .prepare(
      `
      SELECT
        t.stage AS stage,
        COUNT(*) AS tasksCount,
        SUM(CASE WHEN t.completion >= 1 THEN 1 ELSE 0 END) AS completedCount,
        ROUND(AVG(t.completion) * 100, 1) AS completionPercent,
        SUM(t.budget_plan) AS budgetPlan,
        SUM(t.budget_fact) AS budgetFact,
        SUM(t.budget_fact) - SUM(t.budget_plan) AS budgetDelta
      FROM project_tasks t
      JOIN projects p ON p.id = t.project_id
      ${filters.whereSql}
      GROUP BY t.stage
      ORDER BY MIN(t.planned_start), t.stage
      `
    )
    .all(...filters.params);

  const attentionTasks = db
    .prepare(
      `
      SELECT
        p.name AS project,
        t.stage,
        t.work_name AS workName,
        t.responsible,
        t.status,
        t.planned_end AS plannedEnd,
        t.actual_end AS actualEnd,
        t.completion,
        t.budget_plan AS budgetPlan,
        t.budget_fact AS budgetFact,
        CASE
          WHEN t.actual_end IS NOT NULL THEN CAST(JULIANDAY(t.actual_end) - JULIANDAY(t.planned_end) AS INTEGER)
          WHEN t.completion < 1 AND t.planned_end < DATE('now') THEN CAST(JULIANDAY(DATE('now')) - JULIANDAY(t.planned_end) AS INTEGER)
          ELSE 0
        END AS delayDays,
        t.budget_fact - t.budget_plan AS budgetDelta
      FROM project_tasks t
      JOIN projects p ON p.id = t.project_id
      ${filters.whereSql}
      ORDER BY delayDays DESC, budgetDelta DESC
      LIMIT 8
      `
    )
    .all(...filters.params);

  return {
    summary: {
      projectsCount: numberOrZero(summary.projectsCount),
      tasksCount: numberOrZero(summary.tasksCount),
      completedCount: numberOrZero(summary.completedCount),
      inProgressCount: numberOrZero(summary.inProgressCount),
      notStartedCount: numberOrZero(summary.notStartedCount),
      overdueActiveCount: numberOrZero(summary.overdueActiveCount),
      finishedLateCount: numberOrZero(summary.finishedLateCount),
      budgetPlan: numberOrZero(summary.budgetPlan),
      budgetFact: numberOrZero(summary.budgetFact),
      budgetDelta: numberOrZero(summary.budgetFact) - numberOrZero(summary.budgetPlan),
      avgCompletion: numberOrZero(summary.avgCompletion),
    },
    statusCounts,
    budgetByProject,
    progressByProject,
    stageProgress,
    attentionTasks,
  };
}

function getProjects(db) {
  return db
    .prepare("SELECT name FROM projects ORDER BY name")
    .all()
    .map((row) => row.name);
}

function getStatuses(db) {
  return db
    .prepare(
      `
      SELECT DISTINCT status
      FROM project_tasks
      ORDER BY
        CASE status
          WHEN 'Завершено' THEN 1
          WHEN 'В работе' THEN 2
          WHEN 'Не начато' THEN 3
          ELSE 4
        END,
        status
      `
    )
    .all()
    .map((row) => row.status);
}

function getTasks(db, query = {}) {
  const filters = buildFilters(query);
  const limit = Math.min(Number.parseInt(query.limit ?? "500", 10) || 500, 2000);

  return db
    .prepare(
      `
      SELECT
        p.name AS project,
        t.stage,
        t.work_name AS workName,
        t.responsible,
        t.status,
        t.planned_start AS plannedStart,
        t.planned_end AS plannedEnd,
        t.actual_start AS actualStart,
        t.actual_end AS actualEnd,
        t.completion,
        t.budget_plan AS budgetPlan,
        t.budget_fact AS budgetFact,
        t.budget_fact - t.budget_plan AS budgetDelta
      FROM project_tasks t
      JOIN projects p ON p.id = t.project_id
      ${filters.whereSql}
      ORDER BY p.name, t.planned_start, t.excel_row_number
      LIMIT ?
      `
    )
    .all(...filters.params, limit);
}

function getFiles(db) {
  return db
    .prepare(
      `
      SELECT
        p.name AS project,
        sf.file_name AS fileName,
        sf.imported_at AS importedAt,
        sf.rows_count AS rowsCount
      FROM source_files sf
      JOIN projects p ON p.id = sf.project_id
      ORDER BY sf.imported_at DESC, p.name
      `
    )
    .all();
}

function getPlanFact(db, query = {}) {
  const projFilter = query.project ? "WHERE p.name = ?" : "";
  const projParam = query.project ? [query.project] : [];

  const byProject = db
    .prepare(
      `
      SELECT
        p.name AS project,
        COALESCE(pl.plan, 0) AS budgetPlan,
        COALESCE(fx.fact, 0) AS expensesFact,
        COALESCE(fx.fact, 0) - COALESCE(pl.plan, 0) AS delta
      FROM projects p
      LEFT JOIN (
        SELECT project_id, SUM(budget_plan) AS plan
        FROM project_tasks GROUP BY project_id
      ) pl ON pl.project_id = p.id
      LEFT JOIN (
        SELECT e.project_id, SUM(e.amount) AS fact
        FROM contractor_expenses e
        JOIN contractor_documents d ON d.id = e.document_id
        WHERE d.is_confirmation = 0
        GROUP BY e.project_id
      ) fx ON fx.project_id = p.id
      WHERE COALESCE(pl.plan, 0) > 0 OR COALESCE(fx.fact, 0) > 0
      ${query.project ? "AND p.name = ?" : ""}
      ORDER BY expensesFact DESC, p.name
      `
    )
    .all(...projParam);

  const byContractor = db
    .prepare(
      `
      SELECT
        c.name AS contractor,
        SUM(e.amount) AS amount,
        COUNT(DISTINCT d.id) AS docs
      FROM contractor_expenses e
      JOIN contractor_documents d ON d.id = e.document_id
      JOIN contractors c ON c.id = e.contractor_id
      LEFT JOIN projects p ON p.id = e.project_id
      WHERE d.is_confirmation = 0 ${query.project ? "AND p.name = ?" : ""}
      GROUP BY c.name
      ORDER BY amount DESC
      `
    )
    .all(...projParam);

  const byCategory = db
    .prepare(
      `
      SELECT
        COALESCE(e.category, 'прочее') AS category,
        SUM(e.amount) AS amount,
        COUNT(*) AS lines
      FROM contractor_expenses e
      JOIN contractor_documents d ON d.id = e.document_id
      LEFT JOIN projects p ON p.id = e.project_id
      WHERE d.is_confirmation = 0 ${query.project ? "AND p.name = ?" : ""}
      GROUP BY e.category
      ORDER BY amount DESC
      `
    )
    .all(...projParam);

  const documents = db
    .prepare(
      `
      SELECT
        d.doc_type AS docType,
        d.doc_number AS docNumber,
        d.doc_date AS docDate,
        c.name AS contractor,
        p.name AS project,
        d.total_amount AS totalAmount,
        d.is_confirmation AS isConfirmation,
        d.status,
        d.note,
        d.source_file AS sourceFile
      FROM contractor_documents d
      JOIN contractors c ON c.id = d.contractor_id
      LEFT JOIN projects p ON p.id = d.project_id
      ${projFilter}
      ORDER BY d.is_confirmation, d.id
      `
    )
    .all(...projParam);

  const warnings = db
    .prepare(
      `
      SELECT w.level, w.source_file AS sourceFile, w.message
      FROM import_warnings w
      ORDER BY
        CASE w.level WHEN 'error' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, w.id
      `
    )
    .all();

  const budgetPlan = byProject.reduce((s, r) => s + Number(r.budgetPlan), 0);
  const expensesFact = byProject.reduce((s, r) => s + Number(r.expensesFact), 0);

  const summary = {
    budgetPlan,
    expensesFact,
    delta: expensesFact - budgetPlan,
    documentsCount: documents.length,
    confirmationsCount: documents.filter((d) => d.isConfirmation).length,
    contractorsCount: byContractor.length,
    warningsCount: warnings.length,
  };

  return { summary, byProject, byContractor, byCategory, documents, warnings };
}

function getContractors(db, query = {}) {
  const projFilter = query.project ? "AND p.name = ?" : "";
  const params = query.project ? [query.project] : [];

  const rows = db
    .prepare(
      `
      SELECT
        c.id AS contractorId,
        c.name AS contractor,
        c.inn,
        d.id AS docId,
        d.doc_type AS docType,
        d.doc_number AS docNumber,
        d.period,
        p.name AS project,
        e.line_no AS lineNo,
        e.category,
        e.description,
        e.unit,
        e.qty_plan AS qtyPlan,
        e.qty_fact AS qtyFact,
        e.price,
        e.amount,
        CASE
          WHEN e.qty_plan IS NOT NULL AND e.price IS NOT NULL
          THEN CAST(ROUND(e.qty_plan * e.price) AS INTEGER)
          ELSE e.amount
        END AS planAmount
      FROM contractor_expenses e
      JOIN contractor_documents d ON d.id = e.document_id
      JOIN contractors c ON c.id = e.contractor_id
      LEFT JOIN projects p ON p.id = e.project_id
      WHERE d.is_confirmation = 0 ${projFilter}
      ORDER BY c.name, e.id
      `
    )
    .all(...params);

  const byId = new Map();
  for (const row of rows) {
    if (!byId.has(row.contractorId)) {
      byId.set(row.contractorId, {
        contractorId: row.contractorId,
        contractor: row.contractor,
        inn: row.inn,
        projects: new Set(),
        period: row.period,
        factAmount: 0,
        planAmount: 0,
        lines: [],
      });
    }
    const c = byId.get(row.contractorId);
    if (row.project) c.projects.add(row.project);
    c.factAmount += Number(row.amount || 0);
    c.planAmount += Number(row.planAmount || 0);
    const deltaPct =
      row.qtyPlan && row.qtyFact
        ? Math.round(((row.qtyFact - row.qtyPlan) / row.qtyPlan) * 1000) / 10
        : null;
    c.lines.push({
      project: row.project,
      lineNo: row.lineNo,
      category: row.category,
      description: row.description,
      unit: row.unit,
      qtyPlan: row.qtyPlan,
      qtyFact: row.qtyFact,
      amount: Number(row.amount || 0),
      deltaPct,
    });
  }

  const contractors = [...byId.values()]
    .map((c) => ({
      ...c,
      projects: [...c.projects],
      deltaPct: c.planAmount
        ? Math.round(((c.factAmount - c.planAmount) / c.planAmount) * 1000) / 10
        : 0,
    }))
    .sort((a, b) => b.factAmount - a.factAmount);

  return { contractors };
}

function getFormOptions(db) {
  const projects = db.prepare("SELECT name FROM projects ORDER BY name").all().map((r) => r.name);
  const stages = db
    .prepare("SELECT DISTINCT stage FROM project_tasks WHERE stage <> '' ORDER BY stage")
    .all()
    .map((r) => r.stage);
  const responsibles = db
    .prepare("SELECT DISTINCT responsible FROM project_tasks WHERE responsible <> '' ORDER BY responsible")
    .all()
    .map((r) => r.responsible);
  const contractors = db.prepare("SELECT name, inn FROM contractors ORDER BY name").all();
  const units = db
    .prepare("SELECT DISTINCT unit FROM contractor_expenses WHERE unit IS NOT NULL AND unit <> '' ORDER BY unit")
    .all()
    .map((r) => r.unit);
  return {
    projects,
    stages,
    statuses: ["Завершено", "В работе", "Не начато"],
    responsibles,
    contractors,
    units,
    categories: ["работа", "материал", "услуга", "техника"],
  };
}

module.exports = {
  getDashboard,
  getProjects,
  getStatuses,
  getTasks,
  getFiles,
  getPlanFact,
  getContractors,
  getFormOptions,
};
