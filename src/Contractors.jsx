import React, { useState, useEffect } from "react";
import { money, formatQty } from "./format.js";

function CellBar({ cls, value, max, label, align }) {
  if (value === null || value === undefined) {
    return <span style={{ color: "var(--muted-2)" }}>—</span>;
  }
  const width = Math.max(4, Math.min(100, (Number(value) / max) * 100));
  return (
    <span
      className={`cell-bar ${cls}`}
      style={align === "right" ? { justifyContent: "flex-end", width: "100%" } : undefined}
    >
      <i className="fill" style={{ width: `${width}%` }} />
      <span>{label ?? formatQty(value)}</span>
    </span>
  );
}

export default function Contractors({ data }) {
  const contractors = data.contractors || [];
  const [selectedId, setSelectedId] = useState(contractors[0]?.contractorId ?? null);

  useEffect(() => {
    if (contractors.length && !contractors.some((c) => c.contractorId === selectedId)) {
      setSelectedId(contractors[0].contractorId);
    }
  }, [contractors, selectedId]);

  if (!contractors.length) {
    return <div className="empty">Нет данных по подрядчикам для выбранного фильтра.</div>;
  }

  const selected = contractors.find((c) => c.contractorId === selectedId) || contractors[0];
  const lines = selected.lines || [];
  const maxQty = Math.max(1, ...lines.flatMap((l) => [l.qtyPlan || 0, l.qtyFact || 0]));
  const maxAmount = Math.max(1, ...lines.map((l) => l.amount || 0));

  return (
    <>
      <h1 className="page-title">Подрядчики</h1>
      <div className="page-sub">
        Отчёты о выполненных работах · {contractors.length} подрядчиков
      </div>

      <div className="contractors-layout">
        <div>
          {contractors.map((c) => (
            <div
              key={c.contractorId}
              className={`c-card ${c.contractorId === selected.contractorId ? "active" : ""}`}
              onClick={() => setSelectedId(c.contractorId)}
            >
              <h4>{c.contractor}</h4>
              <div className="c-sub">{c.projects.join(", ") || "—"} · январь 2026</div>
              <div className="c-amount">
                <b>{money(c.factAmount)}</b>
                <span className={`delta ${c.deltaPct > 0 ? "over" : "pos"}`}>
                  {c.deltaPct > 0 ? "+" : ""}
                  {c.deltaPct}%
                </span>
              </div>
              <div className="mini-track">
                <i style={{ width: "100%", background: "var(--green)" }} />
              </div>
            </div>
          ))}
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3 style={{ textTransform: "none", fontSize: 18, color: "var(--ink)" }}>
              {selected.contractor}
            </h3>
            <div className="pf-nums">
              <span>План <b>{money(selected.planAmount)}</b></span>
              <span>Факт <b>{money(selected.factAmount)}</b></span>
              <span className={`delta ${selected.deltaPct > 0 ? "over" : "pos"}`}>
                {selected.deltaPct > 0 ? "+" : ""}
                {selected.deltaPct}%
              </span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>№</th>
                  <th>Наименование работ</th>
                  <th>Ед.</th>
                  <th>План</th>
                  <th>Факт</th>
                  <th className="num">Δ, %</th>
                  <th className="num">Сумма</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index}>
                    <td>{line.lineNo ?? index + 1}</td>
                    <td>{line.description}</td>
                    <td>{line.unit || "—"}</td>
                    <td>
                      <CellBar cls="plan" value={line.qtyPlan} max={maxQty} />
                    </td>
                    <td>
                      <CellBar
                        cls={`fact ${line.deltaPct != null && line.deltaPct < 0 ? "over" : ""}`}
                        value={line.qtyFact}
                        max={maxQty}
                      />
                    </td>
                    <td className="num">
                      {line.deltaPct == null ? (
                        "—"
                      ) : (
                        <span
                          className={`delta ${
                            line.deltaPct > 0 ? "over" : line.deltaPct < 0 ? "neg" : ""
                          }`}
                        >
                          {line.deltaPct > 0 ? "+" : ""}
                          {line.deltaPct}
                        </span>
                      )}
                    </td>
                    <td className="num">
                      <CellBar cls="fact" value={line.amount} max={maxAmount} label={money(line.amount)} align="right" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
