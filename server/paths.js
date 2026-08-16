const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const dataDir = path.join(rootDir, "data");
const uploadDir = path.join(rootDir, "uploads");
const dbPath = process.env.DB_PATH || path.join(dataDir, "projects.db");

module.exports = {
  rootDir,
  dataDir,
  uploadDir,
  dbPath,
};
