import React, { useState } from "react";
import { X, Plus, Copy, Trash2 } from "lucide-react";

function emptyRow() {
  return {
    description: "",
    category: "работа",
    unit: "",
    qtyPlan: "",
    qtyFact: "",
    price: "",
    amount: "",
  };
}

function validateRow(row) {
  const e = {};
  if (!row.description.trim()) e.description = "Укажите наименование";
  for (const f of ["qtyPlan", "qtyFact", "price", "amount"]) {
    if (row[f] !== "") {
      const n = Number(row[f]);
      if (!Number.isFinite(n) || n < 0) e[f] = "Число ≥ 0";
    }
  }
  const hasAmount = row.amount !== "";
  const hasQtyPrice = row.qtyFact !== "" && row.price !== "";
  if (!hasAmount && !hasQtyPrice) e.amount = "Сумма или кол-во+цена";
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

export default function ContractorForm({ options, defaultProject, onClose, onSaved }) {
  const [head, setHead] = useState({
    contractorName: "",
    inn: "",
    project: defaultProject || options.projects[0] || "",
    docNumber: "",
  });
  const [rows, setRows] = useState([emptyRow()]);
  const [errors, setErrors] = useState({});
  const [headErrors, setHeadErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const setHeadField = (patch) => {
    setDirty(true);
    setHead((h) => ({ ...h, ...patch }));
  };
  const setRow = (i, patch) => {
    setDirty(true);
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  };
  const addRow = () => {
    setDirty(true);
    setRows((prev) => [...prev, emptyRow()]);
  };
  const dupRow = (i) => {
    setDirty(true);
    setRows((prev) => [...prev.slice(0, i + 1), { ...prev[i] }, ...prev.slice(i + 1)]);
  };
  const delRow = (i) => {
    setDirty(true);
    setRows((prev) => (prev.length === 1 ? prev : prev.filter((_, idx) => idx !== i)));
  };

  const requestClose = () => {
    if (dirty && !window.confirm("Есть несохранённые данные. Закрыть форму без сохранения?")) return;
    onClose();
  };

  async function save() {
    setFormError("");
    const he = {};
    if (!head.contractorName.trim()) he.contractorName = "Укажите подрядчика";
    if (!head.project.trim()) he.project = "Выберите проект";
    setHeadErrors(he);

    const rowErrors = {};
    rows.forEach((row, i) => {
      const e = validateRow(row);
      if (Object.keys(e).length) rowErrors[i] = e;
    });
    setErrors(rowErrors);
    if (Object.keys(he).length || Object.keys(rowErrors).length) {
      setFormError("Исправьте отмеченные поля.");
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/contractor-records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...head, rows }),
      });
      const result = await response.json();

      if (result.errors && result.errors.length) {
        const bad = result.errors.filter((x) => x.index >= 0);
        const newRows = bad.map((x) => rows[x.index]);
        const newErrors = {};
        bad.forEach((x, ni) => {
          newErrors[ni] = x.fields;
        });
        const headFieldErr = result.errors.find((x) => x.index === -1);
        if (headFieldErr) setHeadErrors(headFieldErr.fields);
        if (newRows.length) setRows(newRows);
        setErrors(newErrors);
        setFormError(`Добавлено строк: ${result.inserted}. Не сохранено: ${bad.length}.`);
        if (result.inserted > 0) onSaved(result.inserted, true);
      } else {
        onSaved(result.inserted, false);
        onClose();
      }
    } catch (err) {
      setFormError(err.message || "Не удалось сохранить.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div className="modal">
        <div className="modal-head">
          <h3>Добавить данные подрядчика вручную</h3>
          <button className="icon-btn" onClick={requestClose} aria-label="Закрыть">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-grid" style={{ marginBottom: 16 }}>
            <Field label="Подрядчик" required error={headErrors.contractorName}>
              <input
                list="dl-contractors"
                value={head.contractorName}
                onChange={(e) => setHeadField({ contractorName: e.target.value })}
                placeholder="Название организации"
              />
              <datalist id="dl-contractors">
                {options.contractors.map((c) => (
                  <option key={c.name} value={c.name} />
                ))}
              </datalist>
            </Field>
            <Field label="ИНН" error={headErrors.inn}>
              <input value={head.inn} onChange={(e) => setHeadField({ inn: e.target.value })} placeholder="необязательно" />
            </Field>
            <Field label="Проект" required error={headErrors.project}>
              <input
                list="dl-projects-c"
                value={head.project}
                onChange={(e) => setHeadField({ project: e.target.value })}
              />
              <datalist id="dl-projects-c">
                {options.projects.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </Field>
            <Field label="Номер документа" error={headErrors.docNumber}>
              <input value={head.docNumber} onChange={(e) => setHeadField({ docNumber: e.target.value })} placeholder="напр. СМ-0090" />
            </Field>
          </div>

          {rows.map((row, index) => {
            const e = errors[index] || {};
            return (
              <div className="row-block" key={index}>
                <div className="row-num">Строка {index + 1}</div>
                <div className="row-tools">
                  <button className="icon-btn" title="Дублировать" onClick={() => dupRow(index)}>
                    <Copy size={16} />
                  </button>
                  <button className="icon-btn" title="Удалить" onClick={() => delRow(index)}>
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="form-grid">
                  <Field label="Наименование" required error={e.description} wide>
                    <input value={row.description} onChange={(ev) => setRow(index, { description: ev.target.value })} />
                  </Field>
                  <Field label="Категория">
                    <select value={row.category} onChange={(ev) => setRow(index, { category: ev.target.value })}>
                      {options.categories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Ед. изм.">
                    <input list="dl-units" value={row.unit} onChange={(ev) => setRow(index, { unit: ev.target.value })} />
                  </Field>

                  <Field label="Кол-во план" error={e.qtyPlan}>
                    <input value={row.qtyPlan} onChange={(ev) => setRow(index, { qtyPlan: ev.target.value })} />
                  </Field>
                  <Field label="Кол-во факт" error={e.qtyFact}>
                    <input value={row.qtyFact} onChange={(ev) => setRow(index, { qtyFact: ev.target.value })} />
                  </Field>
                  <Field label="Цена за ед." error={e.price}>
                    <input value={row.price} onChange={(ev) => setRow(index, { price: ev.target.value })} placeholder="₽" />
                  </Field>
                  <Field label="Сумма (₽)" error={e.amount}>
                    <input value={row.amount} onChange={(ev) => setRow(index, { amount: ev.target.value })} placeholder="или кол-во×цена" />
                  </Field>
                </div>
              </div>
            );
          })}

          <button className="btn" onClick={addRow}>
            <Plus size={16} style={{ verticalAlign: "-3px" }} /> Добавить ещё
          </button>

          {formError ? <div className="error-banner" style={{ marginTop: 14 }}>{formError}</div> : null}

          <datalist id="dl-units">
            {options.units.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </div>

        <div className="modal-foot">
          <span style={{ color: "var(--muted)", fontSize: 13 }}>Строк: {rows.length}</span>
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
