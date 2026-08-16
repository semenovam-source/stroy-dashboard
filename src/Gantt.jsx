import React, { useMemo } from "react";

const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export default function Gantt({ tasks }) {
  const model = useMemo(() => {
    const stages = new Map();
    let min = null;
    let max = null;
    const consider = (d) => {
      if (!d) return;
      if (!min || d < min) min = d;
      if (!max || d > max) max = d;
    };
    for (const task of tasks) {
      const ps = parseDate(task.plannedStart);
      const pe = parseDate(task.plannedEnd);
      const fs = parseDate(task.actualStart);
      const fe = parseDate(task.actualEnd);
      consider(ps);
      consider(pe);
      consider(fs);
      consider(fe);
      if (!stages.has(task.stage)) {
        stages.set(task.stage, { stage: task.stage, count: 0, ps: null, pe: null, fs: null, fe: null });
      }
      const g = stages.get(task.stage);
      g.count += 1;
      if (ps && (!g.ps || ps < g.ps)) g.ps = ps;
      if (pe && (!g.pe || pe > g.pe)) g.pe = pe;
      if (fs && (!g.fs || fs < g.fs)) g.fs = fs;
      if (fe && (!g.fe || fe > g.fe)) g.fe = fe;
    }
    return { rows: [...stages.values()], min, max };
  }, [tasks]);

  if (!model.min || !model.max) {
    return <div className="empty">Нет данных для графика</div>;
  }

  const span = model.max - model.min || 1;
  const pct = (d) => (d ? ((d - model.min) / span) * 100 : null);

  const months = [];
  const cursor = new Date(model.min.getFullYear(), model.min.getMonth(), 1);
  while (cursor <= model.max) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }

  const today = new Date();
  const todayPct = today >= model.min && today <= model.max ? pct(today) : null;

  return (
    <div className="gantt">
      <div className="gantt-inner">
        <div className="gantt-head">
          <div className="topbar-label">Этап / задача</div>
          <div className="gantt-months">
            {months.map((m, i) => (
              <div className="m" key={i}>
                {MONTHS[m.getMonth()]} {String(m.getFullYear()).slice(2)}
              </div>
            ))}
          </div>
        </div>

        {model.rows.map((row, index) => (
          <div className="gantt-row" key={row.stage}>
            <div className="g-name">
              <b>{row.stage}</b>
              <span className="g-count">{row.count}</span>
            </div>
            <div className="gantt-lane">
              {row.ps && row.pe ? (
                <div
                  className="g-plan"
                  style={{ left: `${pct(row.ps)}%`, width: `${Math.max(pct(row.pe) - pct(row.ps), 0.5)}%` }}
                />
              ) : null}
              {row.fs && row.fe ? (
                <div
                  className="g-fact"
                  style={{ left: `${pct(row.fs)}%`, width: `${Math.max(pct(row.fe) - pct(row.fs), 0.5)}%` }}
                />
              ) : null}
              {todayPct != null ? (
                <div className="gantt-today" style={{ left: `${todayPct}%` }}>
                  {index === 0 ? <span>Сегодня</span> : null}
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
