import React, { useState, useRef } from "react";
import { Upload, FileSpreadsheet, PencilLine } from "lucide-react";
import { requestJson } from "./api.js";

export default function AddDataButton({ kind, onUpload, onManual }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const label =
    kind === "contractor" ? "Добавить данные подрядчика" : "Добавить данные по проекту";

  async function upload(fileList) {
    const files = Array.from(fileList || []).filter((f) =>
      f.name.toLowerCase().endsWith(".xlsx")
    );
    if (!files.length) {
      onUpload?.("Выберите XLSX-файл.", true);
      return;
    }
    setBusy(true);
    try {
      const formData = new FormData();
      files.forEach((f) => formData.append("files", f));
      const result = await requestJson("/api/upload", { method: "POST", body: formData });
      const rows = result.imported.reduce((sum, item) => sum + item.rows, 0);
      onUpload?.(`Загружено файлов: ${result.imported.length}, строк: ${rows}`);
    } catch (error) {
      onUpload?.(error.message, true);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <div className="topbar-right">
      <button className="btn-primary" onClick={() => setOpen((o) => !o)}>
        <Upload size={17} />
        {busy ? "Загрузка…" : label}
      </button>

      {open ? (
        <div className="add-menu">
          <button onClick={() => fileRef.current?.click()}>
            <FileSpreadsheet size={20} />
            <span>
              <div className="mi-title">Загрузить файл</div>
              <div className="mi-sub">XLSX того же формата</div>
            </span>
          </button>
          <button
            onClick={() => {
              setOpen(false);
              onManual?.();
            }}
          >
            <PencilLine size={20} />
            <span>
              <div className="mi-title">Добавить вручную</div>
              <div className="mi-sub">Ввести записи в форме</div>
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx"
            multiple
            hidden
            onChange={(event) => upload(event.target.files)}
          />
        </div>
      ) : null}
    </div>
  );
}
