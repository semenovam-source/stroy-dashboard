import React, { useState } from "react";
import { X, Plus, Copy, Trash2 } from "lucide-react";

const ALLOWED_STATUS = ["Завершено", "В работе", "Не начато"];

function emptyRow(defaults = {}) {
  return {
    stage: "",
    work: "",
    responsible: "",
    status: "В работе",
    planStart: "",
    planEnd: "",
    factStart: "",
    factEnd: "",
    completion: "",
    budgetPlan: "",
    budgetFact: "",
    ...defaults,
  };
}

// клиентская валидация (зеркалит серверную) — до отправки
function validateRow(row) {
  const e = {};
  if (!row.stage.trim()) e.stage = "Укажите этап";
  if (!row.work.trim()) e.work = "Укажите работу";
  if (!row.status) e.status = "Выберите статус";
  else if (!ALLOWED_STATUS.includes(row.status)) e.status = "Недопустимый статус";
  if (row.planStart && row.planEnd && row.planEnd < row.planStart) e.planEnd = "Конец раньше начала";
  if (row.factStart && row.factEnd && row.factEnd < row.factStart) e.factEnd = "Конец раньше начала";
  if (row.factEnd && !row.factStart) e.factStart = "Нет начала (факт)";
  if (row.completion !== "") {
    const n = Number(row.completion);
    if (!Number.isFinite(n) || n < 0 || n > 100) e.completion = "0–100";
  }
  for (const f of ["budgetPlan", "budgetFact"]) {
    if (row[f] !== "") {
      const n = Number(row[f]);
      if (!Number.isFinite(n) || n < 0) e[f] = "Число ≥ 0";
    }
  }
  if (row.status === "Завершено" && row.completion !== "" && Number(row.completion) < 100)
    e.completion = "Завершено → 100%";
  if (row.status === "Не начато" && row.completion !== "" && Number(row.completion) > 0)
    e.completion = "Не начато → 0";
  return e;
}

function Field({ label, required, error, children, wide }) {
  return (
    <div className={`field ${wide ? "col-2" : ""} ${error ? "invalid" : ""}`}>
      <label>
        {label}
        {required ? <span className="req">*</span> : null}
      </label>
      {children}
      {error ? <span className="err">{error}</span> : null}
    </div>
  );
}

export default function RecordForm({ options, defaultProject, onClose, onSaved }) {
  const [project, setProject] = useState(defaultProject || options.projects[0] || "");
  const [rows, setRows] = useState([emptyRow()]);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const setRow = (index, patch) => {
    setDirty(true);
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };
  const addRow = () => {
    setDirty(true);
    setRows((prev) => [...prev, emptyRow()]);
  };
  const dupRow = (index) => {
    setDirty(true);
    setRows((prev) => [...prev.slice(0, index + 1), { ...prev[index] }, ...prev.slice(index + 1)]);
  };
  const delRow = (index) => {
    setDirty(true);
    setRows((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  const requestClose = () => {
    if (dirty && !window.confirm("Есть несохранённые данные. Закрыть форму без сохранения?")) return;
    onClose();
  };

  async function save() {
    setFormError("");
    if (!project) {
      setFormError("Выберите проект");
      return;
    }
    const clientErrors = {};
    rows.forEach((row, i) => {
      const e = validateRow(row);
      if (Object.keys(e).length) clientErrors[i] = e;
    });
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      setFormError("Исправьте отмеченные поля.");
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project, rows }),
      });
      const result = await response.json();

      if (result.errors && result.errors.length) {
        // частичное сохранение: оставляем только проблемные строки
        const badIndexes = result.errors.map((x) => x.index);
        const newRows = badIndexes.map((i) => rows[i]);
        const newErrors = {};
        result.errors.forEach((x, newIndex) => {
          newErrors[newIndex] = x.fields;
        });
        setRows(newRows.length ? newRows : [emptyRow()]);
        setErrors(newErrors);
        setFormError(
          `Добавлено записей: ${result.inserted}. Не сохранено: ${result.errors.length} — исправьте отмеченное.`
        );
        if (result.inserted > 0) onSaved(result.inserted, true);
      } else {
        onSaved(result.inserted, false);
        onClose();
      }
    } catch (err) {
      setFormError(err.message || "Не удалось сохранить. Проверьте соединение.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div className="modal">
        <div className="modal-head">
          <h3>Добавить работы вручную</h3>
          <button className="icon-btn" onClick={requestClose} aria-label="Закрыть">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-grid" style={{ marginBottom: 16 }}>
            <Field label="Проект" required wide>
              <input
                list="dl-projects"
                value={project}
                onChange={(e) => {
                  setDirty(true);
                  setProject(e.target.value);
                }}
                placeholder="Выберите или введите новый"
              />
              <datalist id="dl-projects">
                {options.projects.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </Field>
          </div>

          {rows.map((row, index) => {
            const e = errors[index] || {};
            return (
              <div className="row-block" key={index}>
                <div className="row-num">Запись {index + 1}</div>
                <div className="row-tools">
                  <button className="icon-btn" title="Дублировать" onClick={() => dupRow(index)}>
                    <Copy size={16} />
                  </button>
                  <button className="icon-btn" title="Удалить" onClick={() => delRow(index)}>
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="form-grid">
                  <Field label="Этап" required error={e.stage}>
                    <input
                      list="dl-stages"
                      value={row.stage}
                      onChange={(ev) => setRow(index, { stage: ev.target.value })}
                    />
                  </Field>
                  <Field label="Работа" required error={e.work} wide>
                    <input value={row.work} onChange={(ev) => setRow(index, { work: ev.target.value })} />
                  </Field>
                  <Field label="Ответственный" error={e.responsible}>
                    <input
                      list="dl-resp"
                      value={row.responsible}
                      onChange={(ev) => setRow(index, { responsible: ev.target.value })}
                    />
                  </Field>

                  <Field label="Статус" required error={e.status}>
                    <select value={row.status} onChange={(ev) => setRow(index, { status: ev.target.value })}>
                      {ALLOWED_STATUS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Плановое начало" error={e.planStart}>
                    <input type="date" value={row.planStart} onChange={(ev) => setRow(index, { planStart: ev.target.value })} />
                  </Field>
                  <Field label="Плановый конец" error={e.planEnd}>
                    <input type="date" value={row.planEnd} onChange={(ev) => setRow(index, { planEnd: ev.target.value })} />
                  </Field>
                  <Field label="Прогресс, %" error={e.completion}>
                    <input value={row.completion} onChange={(ev) => setRow(index, { completion: ev.target.value })} placeholder="0–100" />
                  </Field>

                  <Field label="Факт. начало" error={e.factStart}>
                    <input type="date" value={row.factStart} onChange={(ev) => setRow(index, { factStart: ev.target.value })} />
                  </Field>
                  <Field label="Факт. конец" error={e.factEnd}>
                    <input type="date" value={row.factEnd} onChange={(ev) => setRow(index, { factEnd: ev.target.value })} />
                  </Field>
                  <Field label="Бюджет план" error={e.budgetPlan}>
                    <input value={row.budgetPlan} onChange={(ev) => setRow(index, { budgetPlan: ev.target.value })} placeholder="₽" />
                  </Field>
                  <Field label="Бюджет факт" error={e.budgetFact}>
                    <input value={row.budgetFact} onChange={(ev) => setRow(index, { budgetFact: ev.target.value })} placeholder="₽" />
                  </Field>
                </div>
              </div>
            );
          })}

          <button className="btn" onClick={addRow}>
            <Plus size={16} style={{ verticalAlign: "-3px" }} /> Добавить ещё
          </button>

          {formError ? <div className="error-banner" style={{ marginTop: 14 }}>{formError}</div> : null}

          <datalist id="dl-stages">
            {options.stages.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <datalist id="dl-resp">
            {options.responsibles.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>

        <div className="modal-foot">
          <span style={{ color: "var(--muted)", fontSize: 13 }}>Записей: {rows.length}</span>
          <span className="spacer" />
          <button className="btn ghost" onClick={requestClose} disabled={saving}>
            Отмена
          </button>
          <button className="btn solid" onClick={save} disabled={saving}>
            {saving ? "Сохранение…" : "Сохранить"}
          </button>
        </div>
      </div>
    </div>
  );
}
