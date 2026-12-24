import { useState } from "react";
import { api } from "./api.js";

export default function Login({ onDone }) {
  const [signup, setSignup] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await api(`/api/auth/${signup ? "signup" : "login"}`, { body: form });
      onDone({ token: data.token, user: data.user });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const toggle = () => {
    setSignup(!signup);
    setError("");
  };

  return (
    <main className="auth">
      <section className="hero">
        <a className="logo" href="#/">Krikbuzz <span>Live</span></a>
        <div>
          <h1>Every ball.<br />Every call.</h1>
          <p>Follow the match live, pick your winner and cheer with other fans.</p>
        </div>
        <a href="#/">← Watch without logging in</a>
      </section>

      <section className="panel">
        <form onSubmit={submit} aria-busy={busy}>
          <h2 key={String(signup)}>{signup ? "Create your account" : "Welcome back"}</h2>
          <p className="muted">{signup ? "Sign up to predict and chat." : "Log in to predict and chat."}</p>
          {signup && (
            <label>Name
              <input autoComplete="name" value={form.name} onChange={set("name")} required />
            </label>
          )}
          <label>Email
            <input type="email" autoComplete="email" value={form.email} onChange={set("email")} required />
          </label>
          <label>Password
            <input type="password" autoComplete={signup ? "new-password" : "current-password"}
              placeholder={signup ? "8 characters or more" : ""} minLength={signup ? 8 : undefined}
              value={form.password} onChange={set("password")} required />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button disabled={busy}>{busy ? "Please wait…" : signup ? "Sign up" : "Log in"}</button>
          <button type="button" className="link" onClick={toggle}>
            {signup ? "I already have an account" : "New here? Sign up"}
          </button>
        </form>
      </section>
    </main>
  );
}
