const fs = require("node:fs");
const path = require("node:path");
const { getDb } = require("./db");
const { importXlsx } = require("./importer");

async function main() {
  const folder = path.resolve(process.argv[2] || ".");
  const db = getDb();

  const files = fs
    .readdirSync(folder)
    .filter((fileName) => fileName.endsWith(".xlsx") && !fileName.startsWith("~$"))
    .sort();

  if (files.length === 0) {
    console.log(`В папке ${folder} нет XLSX-файлов для загрузки.`);
    return;
  }

  for (const fileName of files) {
    const filePath = path.join(folder, fileName);
    const result = await importXlsx(db, filePath, fileName);
    console.log(
      `${result.project}: ${result.rows} строк, ${result.replaced ? "заменено" : "загружено"}`
    );
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
