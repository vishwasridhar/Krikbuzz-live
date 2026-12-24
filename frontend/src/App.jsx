import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { useLiveMatch } from "./useLiveMatch.js";

const readSession = () => {
  try {
    return JSON.parse(localStorage.getItem("krikbuzz-session"));
  } catch {
    return null;
  }
};

export default function App() {
  const [session, setSession] = useState(readSession);
  const token = session?.token;
  const live = useLiveMatch(token);

  const saveSession = (value) => {
    try {
      if (value) localStorage.setItem("krikbuzz-session", JSON.stringify(value));
      else localStorage.removeItem("krikbuzz-session");
    } catch {
      /* private window: stay signed in until reload */
    }
    setSession(value);
  };
  // An expired token signs the user out instead of failing forever.
  const call = async (path, body) => {
    try {
      return await api(path, { token, body });
    } catch (error) {
      if (error.status === 401) saveSession(null);
      throw error;
    }
  };

  return (
    <>
      <header>
        <h1>Krikbuzz <span>Live</span></h1>
        <div>
          <i className={live.online ? "dot on" : "dot"} /> {live.online ? "Live" : "Connecting"}
          {session && (
            <>
              <b>{session.user.name}</b>
              <button className="ghost" onClick={() => saveSession(null)}>Log out</button>
            </>
          )}
        </div>
      </header>
      <main>
        {live.error && <p className="banner">{live.error} Retrying…</p>}
        <Scoreboard match={live.match} balls={live.balls} />
        <div className="grid">
          <div>
            {!session && <Auth onDone={saveSession} />}
            {session && <Predict match={live.match} call={call} />}
            {session && <Ask call={call} />}
            <Leaderboard cycle={live.match?.cycle} phase={live.match?.phase} />
          </div>
          <Commentary lines={live.commentary} balls={live.balls} />
          <Chat live={live} signedIn={Boolean(session)} me={session?.user.id} />
        </div>
      </main>
    </>
  );
}

const PHASES = {
  first_innings: "1st innings",
  innings_break: "Innings break",
  second_innings: "2nd innings",
  match_break: "Match over",
};
const ballLabel = (b) => (b.wicket?.isWicket ? "W" : b.runs.total);

function Scoreboard({ match, balls }) {
  if (!match) return <section className="score">Loading match…</section>;
  const { home, away } = match.teams;
  const batting = match.currentInnings === 1 ? home : away;
  const need = match.phase === "second_innings" ? match.target - match.score.runs : null;
  const left = match.totalOvers * 6 - match.score.legalBalls;
  const recent = balls
    .filter((b) => b.cycle === match.cycle && b.innings === match.currentInnings)
    .slice(0, 8)
    .reverse();

  return (
    <section className="score">
      <div className="teams">
        <span className="team csk">{home.shortName}</span> vs{" "}
        <span className="team mi">{away.shortName}</span>
        <em>{PHASES[match.phase]} · Match {match.cycle}</em>
      </div>
      <div className="runs">
        {batting.shortName} {match.score.runs}/{match.score.wickets}
        <small>({match.score.overs} ov)</small>
      </div>
      <p>
        {match.result ||
          (need !== null
            ? `${away.shortName} need ${Math.max(need, 0)} from ${left} balls`
            : match.phase === "innings_break"
              ? `Target ${match.target}`
              : `${home.shortName} batting first`)}
      </p>
      <div className="balls">
        {recent.map((b) => (
          <span key={b.seq} className={b.wicket?.isWicket ? "w" : b.runs.total >= 4 ? "big" : ""}>
            {ballLabel(b)}
          </span>
        ))}
      </div>
    </section>
  );
}

function Auth({ onDone }) {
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

  return (
    <form className="card" onSubmit={submit}>
      <h2>{signup ? "Create account" : "Log in to predict and chat"}</h2>
      {signup && <input placeholder="Name" value={form.name} onChange={set("name")} required />}
      <input type="email" placeholder="Email" value={form.email} onChange={set("email")} required />
      <input type="password" placeholder="Password (8+ characters)" minLength={signup ? 8 : undefined}
        value={form.password} onChange={set("password")} required />
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{signup ? "Sign up" : "Log in"}</button>
      <button type="button" className="link" onClick={() => setSignup(!signup)}>
        {signup ? "I already have an account" : "New here? Sign up"}
      </button>
    </form>
  );
}

function Predict({ match, call }) {
  const [mine, setMine] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!match) return;
    call("/api/predictions/demo").then((d) => setMine(d.predictions)).catch((e) => setError(e.message));
  }, [match?.cycle, match?.phase]);

  if (!match) return null;
  const current = mine.find((p) => p.cycle === match.cycle);
  const open = match.phase === "first_innings" || match.phase === "innings_break";
  const last = mine.find((p) => p.status === "settled");

  const predict = async (predictedWinner) => {
    setError("");
    try {
      const data = await call("/api/predictions", { matchId: "demo", predictedWinner });
      setMine((old) => [data.prediction, ...old]);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <section className="card">
      <h2>Who will win?</h2>
      {current ? (
        <p>You picked <b>{current.predictedWinner}</b>
          {current.status === "settled" ? ` · ${current.points} points` : " · waiting for result"}</p>
      ) : open ? (
        <div className="row">
          {[match.teams.home.shortName, match.teams.away.shortName].map((team) => (
            <button key={team} className={team.toLowerCase()} onClick={() => predict(team)}>{team}</button>
          ))}
        </div>
      ) : (
        <p className="muted">Predictions are closed until the next match.</p>
      )}
      {last && last !== current && (
        <p className="muted">Last result: {last.predictedWinner} · {last.points} points</p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function Ask({ call }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);

  const ask = async (text) => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const data = await call("/api/ask", { matchId: "demo", question: text });
      setAnswer(data.answer);
    } catch (e) {
      setAnswer(e.message);
    }
    setBusy(false);
  };

  return (
    <section className="card">
      <h2>Ask the Match</h2>
      <form className="row" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <input value={question} maxLength={300} placeholder="Ask about this match"
          onChange={(e) => setQuestion(e.target.value)} />
        <button disabled={busy}>Ask</button>
      </form>
      <div className="chips">
        {["Who is winning?", "Current run rate?", "What happened in the last over?"].map((q) => (
          <button key={q} className="ghost" onClick={() => { setQuestion(q); ask(q); }}>{q}</button>
        ))}
      </div>
      {answer && <p className="answer">{answer}</p>}
    </section>
  );
}

function Leaderboard({ cycle, phase }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    // Settlement runs just after the match ends, so look again shortly.
    const load = () => api("/api/leaderboard?limit=10").then((d) => setRows(d.leaderboard)).catch(() => {});
    load();
    const timer = setTimeout(load, 3000);
    return () => clearTimeout(timer);
  }, [cycle, phase]);

  return (
    <section className="card">
      <h2>Leaderboard</h2>
      {rows.length === 0 && <p className="muted">No points yet. Make a prediction.</p>}
      <ol className="board">
        {rows.map((r) => (
          <li key={r.rank}><span>{r.rank}. {r.username}</span><b>{r.totalPoints}</b></li>
        ))}
      </ol>
    </section>
  );
}

function Commentary({ lines, balls }) {
  const text = new Map(lines.map((l) => [l.seq, l.text]));
  return (
    <section className="card feed">
      <h2>Commentary</h2>
      <ul>
        {balls.map((b) => (
          <li key={b.seq}>
            <span className={b.wicket?.isWicket ? "tag w" : "tag"}>{ballLabel(b)}</span>
            {text.get(b.seq) || `${b.over}.${b.ball} ${b.bowler} to ${b.batsman}`}
          </li>
        ))}
      </ul>
      {balls.length === 0 && <p className="muted">Waiting for the next ball…</p>}
    </section>
  );
}

function Chat({ live, signedIn, me }) {
  const [text, setText] = useState("");
  const list = useRef(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [live.messages]);

  const send = (e) => {
    e.preventDefault();
    if (text.trim() && live.sendChat(text)) setText("");
  };

  return (
    <section className="card chat">
      <h2>Fan chat</h2>
      {!signedIn ? (
        <p className="muted">Log in to read and send messages.</p>
      ) : (
        <>
          <ul ref={list}>
            {live.messages.map((m) => (
              <li key={m.id} className={m.senderId === me ? "mine" : ""}>
                <b>{m.username}</b> {m.message}
              </li>
            ))}
          </ul>
          {live.chatError && <p className="error">{live.chatError}</p>}
          <form className="row" onSubmit={send}>
            <input value={text} maxLength={500} placeholder="Cheer for your team"
              onChange={(e) => setText(e.target.value)} />
            <button>Send</button>
          </form>
        </>
      )}
    </section>
  );
}
