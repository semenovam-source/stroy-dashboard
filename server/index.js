const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
const { getDb } = require("./db");
const { importXlsx } = require("./importer");
const {
  getDashboard,
  getFiles,
  getPlanFact,
  getContractors,
  getFormOptions,
  getProjects,
  getStatuses,
  getTasks,
} = require("./queries");
const { insertTaskRecords, insertContractorRecords } = require("./records");
const { rootDir, uploadDir } = require("./paths");

fs.mkdirSync(uploadDir, { recursive: true });

const app = express();
const port = Number(process.env.PORT || 3000);
const db = getDb();

const upload = multer({
  dest: uploadDir,
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 20,
  },
});

app.use(express.json());

app.get("/api/health", (request, response) => {
  response.json({ ok: true });
});

app.get("/api/dashboard", (request, response, next) => {
  try {
    response.json(getDashboard(db, request.query));
  } catch (error) {
    next(error);
  }
});

app.get("/api/projects", (request, response, next) => {
  try {
    response.json({
      projects: getProjects(db),
      statuses: getStatuses(db),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/tasks", (request, response, next) => {
  try {
    response.json({ tasks: getTasks(db, request.query) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/files", (request, response, next) => {
  try {
    response.json({ files: getFiles(db) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/plan-fact", (request, response, next) => {
  try {
    response.json(getPlanFact(db, request.query));
  } catch (error) {
    next(error);
  }
});

app.get("/api/contractors", (request, response, next) => {
  try {
    response.json(getContractors(db, request.query));
  } catch (error) {
    next(error);
  }
});

app.get("/api/form-options", (request, response, next) => {
  try {
    response.json(getFormOptions(db));
  } catch (error) {
    next(error);
  }
});

app.post("/api/records", (request, response, next) => {
  try {
    const result = insertTaskRecords(db, request.body || {});
    const status = result.inserted === 0 && result.errors.length ? 400 : 200;
    response.status(status).json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/contractor-records", (request, response, next) => {
  try {
    const result = insertContractorRecords(db, request.body || {});
    const status = result.inserted === 0 && result.errors.length ? 400 : 200;
    response.status(status).json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/upload", upload.array("files"), async (request, response) => {
  const files = request.files || [];
  const imported = [];
  const errors = [];

  for (const file of files) {
    try {
      imported.push(await importXlsx(db, file.path, file.originalname));
    } catch (error) {
      errors.push({
        file: file.originalname,
        message: error.message,
      });
    } finally {
      fs.rmSync(file.path, { force: true });
    }
  }

  const status = errors.length ? 400 : 200;
  response.status(status).json({
    imported,
    errors,
    dashboard: getDashboard(db),
    files: getFiles(db),
    projects: getProjects(db),
    statuses: getStatuses(db),
  });
});

if (process.env.NODE_ENV === "production") {
  const distDir = path.join(rootDir, "dist");
  app.use(express.static(distDir));
  app.get("*", (request, response) => {
    response.sendFile(path.join(distDir, "index.html"));
  });
}

app.use((error, request, response, next) => {
  const message = error.message || "Ошибка сервера";
  response.status(500).json({ message });
});

app.listen(port, () => {
  console.log(`Сервер запущен: http://localhost:${port}`);
});
