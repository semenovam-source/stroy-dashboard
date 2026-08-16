import React from "react";
import Gantt from "./Gantt.jsx";
import { money, formatPercent, statusColors } from "./format.js";

function deltaClass(delta) {
  // экономия (факт < план) — хорошо (зелёный), перерасход — плохо (красный)
  if (delta > 0) return "delta neg";
  return "delta pos";
}

export default function Dashboard({ dashboard, tasks, projectName }) {
  const s = dashboard.summary;
  const donut = Math.round(s.avgCompletion * 100);
  const budgetDeltaPct = s.budgetPlan
    ? Math.round(((s.budgetFact - s.budgetPlan) / s.budgetPlan) * 1000) / 10
    : 0;
  const maxStagePlan = Math.max(1, ...dashboard.stageProgress.map((x) => x.budgetPlan || 0));

  return (
    <>
      <div className="cards-row">
        <div className="card card-object">
          <div className="card-label">Объект</div>
          <h2>{projectName || "Все проекты"}</h2>
          <span>{s.tasksCount} работ в базе</span>
        </div>

        <div className="card">
          <div className="card-label">Готовность проекта</div>
          <div className="donut-card">
            <div className="donut" style={{ "--p": donut }} data-label={`${donut}%`} />
            <div className="donut-info">
              <strong>
                {s.completedCount} из {s.tasksCount}
              </strong>
              <span>задач выполнено</span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-label">Задач в работе</div>
          <div className="big-number blue">{s.inProgressCount}</div>
          <div className="sub">
            {s.tasksCount ? Math.round((s.inProgressCount / s.tasksCount) * 100) : 0}% от всех задач
          </div>
        </div>

        <div className="card">
          <div className="card-label">Требуют внимания</div>
          <div className="big-number amber">{s.overdueActiveCount}</div>
          <div className="sub">
            {s.tasksCount ? Math.round((s.overdueActiveCount / s.tasksCount) * 100) : 0}% от всех задач
          </div>
        </div>

        <div className="card">
          <div className="card-label">Бюджет</div>
          <div style={{ display: "flex", alignItems: "baseline" }}>
            <div className="big-number">{money(s.budgetFact)}</div>
            <span className={`chip ${budgetDeltaPct <= 0 ? "green" : "red"}`}>
              {budgetDeltaPct > 0 ? "+" : ""}
              {budgetDeltaPct}%
            </span>
          </div>
          <div className="budget-grid">
            <div>
              <div className="bl">План</div>
              <div className="bv">{money(s.budgetPlan)}</div>
            </div>
            <div>
              <div className="bl">Факт</div>
              <div className="bv">{money(s.budgetFact)}</div>
            </div>
            <div>
              <div className="bl">Отклонение</div>
              <div className={`bv ${deltaClass(s.budgetDelta)}`}>{money(s.budgetDelta)}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <h3>Прогресс по этапам</h3>
          </div>
          <table className="stage-table">
            <thead>
              <tr>
                <th>Этап</th>
                <th> </th>
                <th>Готовность</th>
                <th>Задачи</th>
                <th>Выполнено</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.stageProgress.map((stage) => (
                <tr key={stage.stage}>
                  <td className="name">{stage.stage}</td>
                  <td className="bar">
                    <div className="bar-track">
                      <i style={{ width: `${stage.completionPercent}%` }} />
                    </div>
                  </td>
                  <td className="r">{Math.round(stage.completionPercent)}%</td>
                  <td className="r">{stage.tasksCount}</td>
                  <td className="r">{stage.completedCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>План–факт бюджета</h3>
            <div className="legend">
              <span><i className="dot" style={{ background: "#c9d2dc" }} />План</span>
              <span><i className="dot" style={{ background: "var(--green)" }} />Факт</span>
            </div>
          </div>
          {dashboard.stageProgress.map((stage) => (
            <div className="pf-row" key={stage.stage}>
              <div className="pf-name">{stage.stage}</div>
              <div className="pf-bars">
                <div className="track">
                  <div
                    className="plan"
                    style={{ width: `${((stage.budgetPlan || 0) / maxStagePlan) * 100}%` }}
                  />
                  <div
                    className="fact"
                    style={{ width: `${((stage.budgetFact || 0) / maxStagePlan) * 100}%` }}
                  />
                </div>
                <div className="pf-nums">
                  <span><b>{money(stage.budgetPlan)}</b></span>
                  <span><b>{money(stage.budgetFact)}</b></span>
                  <span className={deltaClass(stage.budgetDelta)}>
                    {stage.budgetDelta > 0 ? "+" : ""}
                    {money(stage.budgetDelta)}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>График Ганта</h3>
          <div className="legend">
            <span><i className="dot" style={{ background: "var(--green-soft)" }} />План</span>
            <span><i className="dot" style={{ background: "var(--green)" }} />Факт</span>
          </div>
        </div>
        <Gantt tasks={tasks} />
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>Задачи, требующие внимания</h3>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Задача</th>
                <th>Этап</th>
                <th>Ответственный</th>
                <th>План</th>
                <th>Факт</th>
                <th>Прогресс</th>
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.attentionTasks.map((task, index) => (
                <tr key={index}>
                  <td>{task.workName}</td>
                  <td>{task.stage}</td>
                  <td>{task.responsible}</td>
                  <td>{task.plannedEnd || "—"}</td>
                  <td>{task.actualEnd || "—"}</td>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div className="bar-track" style={{ width: 70 }}>
                        <i
                          style={{
                            width: `${Math.round(task.completion * 100)}%`,
                            background: task.completion >= 1 ? "var(--green)" : "var(--amber)",
                          }}
                        />
                      </div>
                      <span>{formatPercent(task.completion)}</span>
                    </div>
                  </td>
                  <td>
                    <span className="status-pill" style={{ "--status": statusColors[task.status] || "#98a2b3" }}>
                      {task.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
