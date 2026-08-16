import React, { useState, useEffect, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { LayoutDashboard, HardHat, LogOut } from "lucide-react";
import { requestJson } from "./api.js";
import Dashboard from "./Dashboard.jsx";
import Contractors from "./Contractors.jsx";
import AddDataButton from "./AddDataButton.jsx";
import RecordForm from "./RecordForm.jsx";
import ContractorForm from "./ContractorForm.jsx";
import LoginScreen from "./LoginScreen.jsx";
import "./styles.css";

function App() {
  const [authed, setAuthed] = useState(() => sessionStorage.getItem("authed") === "1");
  const [screen, setScreen] = useState("dashboard");
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState("");
  const [dashboard, setDashboard] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [contractors, setContractors] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const [formKind, setFormKind] = useState(null); // 'task' | 'contractor' | null
  const [options, setOptions] = useState(null);

  const suffix = project ? `?project=${encodeURIComponent(project)}` : "";

  const loadMeta = useCallback(async () => {
    const [meta, opts] = await Promise.all([
      requestJson("/api/projects"),
      requestJson("/api/form-options"),
    ]);
    setProjects(meta.projects);
    setProject((current) => current || meta.projects[0] || "");
    setOptions(opts);
  }, []);

  const loadScreen = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (screen === "dashboard") {
        const [dash, taskData] = await Promise.all([
          requestJson(`/api/dashboard${suffix}`),
          requestJson(`/api/tasks${suffix}`),
        ]);
        setDashboard(dash);
        setTasks(taskData.tasks);
      } else {
        setContractors(await requestJson(`/api/contractors${suffix}`));
      }
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [screen, suffix]);

  useEffect(() => {
    if (authed) loadMeta();
  }, [loadMeta, authed]);

  useEffect(() => {
    if (authed) loadScreen();
  }, [loadScreen, authed]);

  function showToast(message, isError = false) {
    setToast({ message, isError });
    setTimeout(() => setToast(null), 3500);
  }

  function afterUpload(message, isError) {
    showToast(message, isError);
    if (!isError) {
      loadMeta();
      loadScreen();
    }
  }

  function openManualForm() {
    if (!options) {
      showToast("Секунду, загружаю списки…");
      return;
    }
    setFormKind(screen === "contractors" ? "contractor" : "task");
  }

  function onFormSaved(count) {
    showToast(`Сохранено записей: ${count}`);
    loadMeta();
    loadScreen();
  }

  if (!authed) {
    return (
      <LoginScreen
        onLogin={() => {
          sessionStorage.setItem("authed", "1");
          setAuthed(true);
        }}
      />
    );
  }

  function logout() {
    sessionStorage.removeItem("authed");
    setAuthed(false);
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <button
          className={`side-btn ${screen === "dashboard" ? "active" : ""}`}
          onClick={() => setScreen("dashboard")}
          title="Дашборд"
        >
          <LayoutDashboard size={20} />
        </button>
        <button
          className={`side-btn ${screen === "contractors" ? "active" : ""}`}
          onClick={() => setScreen("contractors")}
          title="Подрядчики"
        >
          <HardHat size={20} />
        </button>
        <div className="side-spacer" />
        <button className="side-btn" onClick={logout} title="Выйти">
          <LogOut size={20} />
        </button>
      </aside>

      <main className="content">
        <div className="topbar">
          <span className="topbar-label">Проект</span>
          <div className="project-tabs">
            {projects.map((name) => (
              <button
                key={name}
                className={`pill ${name === project ? "active" : ""}`}
                onClick={() => setProject(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <AddDataButton
            kind={screen === "contractors" ? "contractor" : "project"}
            onUpload={afterUpload}
            onManual={openManualForm}
          />
        </div>

        {error ? <div className="error-banner">{error}</div> : null}

        {loading ? (
          <div className="loading">Загрузка…</div>
        ) : screen === "dashboard" ? (
          dashboard ? <Dashboard dashboard={dashboard} tasks={tasks} projectName={project} /> : null
        ) : contractors ? (
          <Contractors data={contractors} />
        ) : null}
      </main>

      {formKind === "task" && options ? (
        <RecordForm
          options={options}
          defaultProject={project}
          onClose={() => setFormKind(null)}
          onSaved={onFormSaved}
        />
      ) : null}
      {formKind === "contractor" && options ? (
        <ContractorForm
          options={options}
          defaultProject={project}
          onClose={() => setFormKind(null)}
          onSaved={onFormSaved}
        />
      ) : null}

      {toast ? (
        <div className={`toast ${toast.isError ? "err" : "ok"}`}>{toast.message}</div>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
