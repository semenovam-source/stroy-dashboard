const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const { dataDir, dbPath } = require("./paths");

let database;

function getDb() {
  if (!database) {
    fs.mkdirSync(dataDir, { recursive: true });
    database = new DatabaseSync(dbPath);
    database.exec("PRAGMA foreign_keys = ON");
    createSchema(database);
  }

  return database;
}

function createSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS source_files (
      id INTEGER PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id),
      file_name TEXT NOT NULL UNIQUE,
      file_path TEXT,
      file_hash TEXT NOT NULL,
      imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      rows_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS project_tasks (
      id INTEGER PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id),
      source_file_id INTEGER NOT NULL REFERENCES source_files(id) ON DELETE CASCADE,
      excel_row_number INTEGER NOT NULL,

      stage TEXT NOT NULL,
      work_name TEXT NOT NULL,
      responsible TEXT NOT NULL,
      status TEXT NOT NULL,

      planned_start TEXT NOT NULL,
      planned_end TEXT NOT NULL,
      actual_start TEXT,
      actual_end TEXT,

      completion REAL NOT NULL,
      budget_plan INTEGER NOT NULL,
      budget_fact INTEGER NOT NULL,

      loaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

      CHECK (completion >= 0 AND completion <= 1),
      CHECK (budget_plan >= 0),
      CHECK (budget_fact >= 0),
      UNIQUE(source_file_id, excel_row_number)
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_project
      ON project_tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_status
      ON project_tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_stage
      ON project_tasks(stage);
    CREATE INDEX IF NOT EXISTS idx_tasks_responsible
      ON project_tasks(responsible);
    CREATE INDEX IF NOT EXISTS idx_tasks_dates
      ON project_tasks(planned_start, planned_end);

    CREATE VIEW IF NOT EXISTS v_project_tasks AS
    SELECT
      p.name AS project,
      t.stage,
      t.work_name,
      t.responsible,
      t.status,
      t.planned_start,
      t.planned_end,
      t.actual_start,
      t.actual_end,
      t.completion,
      t.budget_plan,
      t.budget_fact,
      t.excel_row_number,
      sf.file_name,
      t.loaded_at
    FROM project_tasks t
    JOIN projects p ON p.id = t.project_id
    JOIN source_files sf ON sf.id = t.source_file_id;

    CREATE VIEW IF NOT EXISTS "Все_работы" AS
    SELECT
      p.name AS "Проект",
      t.stage AS "Этап",
      t.work_name AS "Работа",
      t.responsible AS "Ответственный",
      t.status AS "Статус",
      t.planned_start AS "Плановое начало",
      t.planned_end AS "Плановый конец",
      t.actual_start AS "Фактическое начало",
      t.actual_end AS "Фактический конец",
      t.completion AS "Завершение",
      t.budget_plan AS "Бюджет план",
      t.budget_fact AS "Бюджет факт",
      t.excel_row_number AS "Строка Excel",
      sf.file_name AS "Файл"
    FROM project_tasks t
    JOIN projects p ON p.id = t.project_id
    JOIN source_files sf ON sf.id = t.source_file_id;

    CREATE VIEW IF NOT EXISTS "Загруженные_файлы" AS
    SELECT
      p.name AS "Проект",
      sf.file_name AS "Файл",
      sf.imported_at AS "Дата загрузки",
      sf.rows_count AS "Количество строк"
    FROM source_files sf
    JOIN projects p ON p.id = sf.project_id;

    /* ===== Урок 2: подрядчики, документы, фактические расходы ===== */

    CREATE TABLE IF NOT EXISTS contractors (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      inn TEXT UNIQUE,
      phone TEXT,
      email TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    -- варианты написания названия одной организации -> один подрядчик
    CREATE TABLE IF NOT EXISTS contractor_aliases (
      id INTEGER PRIMARY KEY,
      contractor_id INTEGER NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
      alias TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS contractor_documents (
      id INTEGER PRIMARY KEY,
      contractor_id INTEGER NOT NULL REFERENCES contractors(id),
      project_id INTEGER REFERENCES projects(id),
      doc_type TEXT NOT NULL,                 -- отчёт / табель / накладная / акт услуг / КС-2
      doc_number TEXT,
      doc_date TEXT,
      period TEXT,                            -- напр. '2026-01'
      source_file TEXT NOT NULL UNIQUE,
      file_hash TEXT,
      total_amount INTEGER NOT NULL DEFAULT 0,
      vat_amount INTEGER NOT NULL DEFAULT 0,
      is_confirmation INTEGER NOT NULL DEFAULT 0,  -- 1 = подтверждающий акт (КС-2), сумму не дублируем
      confirms_document_id INTEGER REFERENCES contractor_documents(id),
      status TEXT NOT NULL DEFAULT 'ok',       -- ok / warning
      note TEXT,
      loaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS contractor_expenses (
      id INTEGER PRIMARY KEY,
      document_id INTEGER NOT NULL REFERENCES contractor_documents(id) ON DELETE CASCADE,
      contractor_id INTEGER NOT NULL REFERENCES contractors(id),
      project_id INTEGER REFERENCES projects(id),
      stage TEXT,
      category TEXT,                           -- работа / материал / услуга / техника
      line_no INTEGER,
      description TEXT NOT NULL,
      unit TEXT,
      qty_plan REAL,
      qty_fact REAL,
      price REAL,
      amount INTEGER NOT NULL DEFAULT 0,        -- сумма без НДС
      loaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (amount >= 0)
    );

    -- журнал предупреждений/ошибок загрузки
    CREATE TABLE IF NOT EXISTS import_warnings (
      id INTEGER PRIMARY KEY,
      document_id INTEGER REFERENCES contractor_documents(id) ON DELETE CASCADE,
      source_file TEXT,
      level TEXT NOT NULL DEFAULT 'warning',    -- info / warning / error
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_exp_project ON contractor_expenses(project_id);
    CREATE INDEX IF NOT EXISTS idx_exp_contractor ON contractor_expenses(contractor_id);
    CREATE INDEX IF NOT EXISTS idx_exp_document ON contractor_expenses(document_id);
    CREATE INDEX IF NOT EXISTS idx_docs_project ON contractor_documents(project_id);

    -- удобное представление расходов по-русски
    CREATE VIEW IF NOT EXISTS "Расходы_подрядчиков" AS
    SELECT
      p.name AS "Проект",
      c.name AS "Подрядчик",
      d.doc_type AS "Тип документа",
      d.doc_number AS "Номер документа",
      d.period AS "Период",
      e.stage AS "Этап",
      e.category AS "Категория",
      e.description AS "Наименование",
      e.unit AS "Ед.изм",
      e.qty_fact AS "Кол-во",
      e.price AS "Цена",
      e.amount AS "Сумма",
      d.source_file AS "Файл"
    FROM contractor_expenses e
    JOIN contractor_documents d ON d.id = e.document_id
    JOIN contractors c ON c.id = e.contractor_id
    LEFT JOIN projects p ON p.id = e.project_id;

    -- план-факт по проектам: смета (план) vs фактические расходы подрядчиков
    CREATE VIEW IF NOT EXISTS "ПланФакт_2026" AS
    SELECT
      p.name AS "Проект",
      COALESCE(pl.budget_plan, 0) AS "Смета_план",
      COALESCE(fx.expenses, 0) AS "Факт_расходы",
      COALESCE(fx.expenses, 0) - COALESCE(pl.budget_plan, 0) AS "Отклонение"
    FROM projects p
    LEFT JOIN (
      SELECT project_id, SUM(budget_plan) AS budget_plan
      FROM project_tasks GROUP BY project_id
    ) pl ON pl.project_id = p.id
    LEFT JOIN (
      SELECT e.project_id, SUM(e.amount) AS expenses
      FROM contractor_expenses e
      JOIN contractor_documents d ON d.id = e.document_id
      WHERE d.is_confirmation = 0
      GROUP BY e.project_id
    ) fx ON fx.project_id = p.id;
  `);
}

function runInTransaction(db, callback) {
  db.exec("BEGIN");
  try {
    const result = callback();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

module.exports = {
  getDb,
  createSchema,
  runInTransaction,
};
