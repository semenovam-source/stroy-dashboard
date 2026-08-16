import React, { useState } from "react";
import { Building2, LogIn } from "lucide-react";

export default function LoginScreen({ onLogin }) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function submit(event) {
    event.preventDefault();
    setError("");
    if (!login.trim() || !password.trim()) {
      setError("Введите логин и пароль.");
      return;
    }
    setBusy(true);
    // Демо-вход: принимаем любые непустые данные (учебный проект, без реальной защиты)
    setTimeout(() => {
      setBusy(false);
      onLogin(login.trim());
    }, 350);
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">
          <Building2 size={26} />
        </div>
        <h1>Отчёт по строительным проектам</h1>
        <p className="login-sub">Вход в систему</p>

        <label className="field">
          <span>Логин</span>
          <input
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            placeholder="Ваш логин"
            autoFocus
          />
        </label>

        <label className="field">
          <span>Пароль</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Ваш пароль"
          />
        </label>

        {error ? <div className="login-error">{error}</div> : null}

        <button className="btn solid login-btn" type="submit" disabled={busy}>
          <LogIn size={17} />
          {busy ? "Вход…" : "Войти"}
        </button>

        <div className="login-hint">Демо-доступ: введите любой логин и пароль</div>
      </form>
    </div>
  );
}
