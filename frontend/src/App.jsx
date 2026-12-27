import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { useLiveMatch } from "./useLiveMatch.js";
import Login from "./Login.jsx";
import Ask from "./Ask.jsx";
import OverPredict from "./OverPredict.jsx";
import WinnerPredict from "./WinnerPredict.jsx";
import LiveScores from "./LiveScores.jsx";
import RealExtras from "./RealExtras.jsx";
import { readStore, writeStore } from "./store.js";
import {
  alertsSupported,
  syncAlerts,
  enableAlerts,
  disableAlerts,
} from "./alerts.js";

// The simulator is hidden. Set VITE_SHOW_DEMO=true to bring it back.
const SHOW_DEMO = import.meta.env.VITE_SHOW_DEMO === "true";

const readSession = () => readStore("krikbuzz-session");

// Hash routing: #/login is its own page and needs no server rewrite rules.
function useRoute() {
  const [route, setRoute] = useState(window.location.hash);
  useEffect(() => {
    const update = () => setRoute(window.location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return route;
}

export default function App() {
  const route = useRoute();
  const [session, setSession] = useState(readSession);
  const token = session?.token;
  const [expired, setExpired] = useState(false);
  const live = useLiveMatch(token, () => {
    setExpired(true);
    saveSession(null);
  });
  const [showAdmin, setShowAdmin] = useState(false);
  const isAdmin = session?.user.role === "admin";

  const saveSession = (value) => {
    writeStore("krikbuzz-session", value);
    if (value) setExpired(false);
    setSession(value);
  };
  const [tab, setTab] = useState("live");
  const logOut = () => {
    setExpired(false);
    disableAlerts(token).catch(() => {});
    saveSession(null);
  };
  useEffect(() => {
    document.title =
      route === "#/login" && !session
        ? "Log in · Krikbuzz Live"
        : "Krikbuzz Live";
  }, [route, session]);
  // An expired token signs the user out instead of failing forever.
  const call = async (path, body) => {
    try {
      return await api(path, { token, body });
    } catch (error) {
      if (error.status === 401) {
        setExpired(true);
        saveSession(null);
      }
      throw error;
    }
  };

  if (route === "#/login" && !session) {
    return (
      <Login
        onDone={(value, asAdmin) => {
          saveSession(value);
          // Admin login lands with the match controls already open.
          setShowAdmin(asAdmin);
          window.location.hash = "#/";
        }}
      />
    );
  }

  const { match, fetched, online, wicket } = live;
  const loading = !match && !fetched && !live.error;

  return (
    <>
      {/* A button, not a link: the hash is used for routing. */}
      <button
        className="skip"
        onClick={() => document.getElementById("content").focus()}
      >
        Skip to content
      </button>
      <header>
        <h1>
          Krikbuzz <span>Live</span>
        </h1>
        <div>
          <span className="status" role="status">
            <i className={online ? "dot on" : "dot"} aria-hidden="true" />
            {online ? "Live" : live.error ? "Offline" : "Connecting"}
          </span>
          {!session && (
            <a className="button" href="#/login">
              Log in
            </a>
          )}
          {session && (
            <>
              <b className="who">{session.user.name}</b>
              {SHOW_DEMO && isAdmin && (
                <button
                  className="ghost"
                  aria-expanded={showAdmin}
                  onClick={() => setShowAdmin(!showAdmin)}
                >
                  Admin
                </button>
              )}
              <button className="ghost" onClick={logOut}>
                Log out
              </button>
            </>
          )}
        </div>
      </header>
      <main id="content" tabIndex={-1} data-tab={tab}>
        {live.error && (
          <p className="banner" role="alert">
            {live.error}{" "}
            {match && live.savedAt
              ? `Showing the scorecard saved at ${new Date(live.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. `
              : ""}
            Retrying…
          </p>
        )}
        <LiveScores
          extra={
            SHOW_DEMO
              ? null
              : (m) => <RealExtras key={m.id} match={m} signedIn={Boolean(session)} call={call} />
          }
        />
        {!SHOW_DEMO && session && <Alerts token={token} />}
        {!SHOW_DEMO && (
          <Chat
            live={live}
            signedIn={Boolean(session)}
            me={session?.user.id}
            expired={expired}
          />
        )}
        {SHOW_DEMO && (
          <>
        {isAdmin && showAdmin && <Admin match={match} call={call} />}
        <Scoreboard
          match={match}
          balls={live.balls}
          loading={loading}
          autoRestart={live.autoRestart}
        />
        {session && match && <Alerts token={token} />}
        <Summaries list={live.summaries} />
        <div className="grid">
          <div className="col play">
            {!session && (
              <section className="card join">
                <h2>Join the match</h2>
                <p className="muted">Log in to predict the winner and chat.</p>
                <a className="button" href="#/login">
                  Log in or sign up
                </a>
              </section>
            )}
            {session && match && <OverPredict match={match} call={call} />}
            {session && match && <WinnerPredict match={match} call={call} />}
            {session && <Ask call={call} />}
            <Leaderboard
              cycle={match?.cycle}
              phase={match?.phase}
              over={Math.floor((match?.score.legalBalls ?? 0) / 6)}
            />
          </div>
          <div className="col live">
            <Commentary
              lines={live.commentary}
              balls={live.balls}
              loading={loading}
            />
          </div>
          <div className="col chatcol">
            <Chat
              live={live}
              signedIn={Boolean(session)}
              me={session?.user.id}
              expired={expired}
            />
          </div>
        </div>
          </>
        )}
      </main>
      {SHOW_DEMO && (
      <nav className="tabs" aria-label="Sections">
        {[
          ["live", "Commentary"],
          ["play", "Predict"],
          ["chatcol", "Fan chat"],
        ].map(([id, label]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>
      )}
      {SHOW_DEMO && wicket && (
        <div className="wicket-flash" key={wicket.seq} role="alert">
          <strong>WICKET!</strong>
          <span>{wicket.wicket.playerOut || wicket.batsman} is out</span>
        </div>
      )}
    </>
  );
}

function Summaries({ list }) {
  if (!list.length) return null;
  return (
    <section
      className="card summaries"
      aria-label="Innings summaries"
      aria-live="polite"
    >
      {list.map((s) => (
        <article key={`${s.cycle}-${s.innings}`}>
          <h2>
            Match {s.cycle}, {s.innings === 1 ? "1st" : "2nd"} innings: {s.team}{" "}
            {s.score}
          </h2>
          <p>{s.summary}</p>
          <ol>
            {s.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ol>
          <p className="muted small">
            {s.source === "ai" ? "Written by AI" : "Automatic summary"}
          </p>
        </article>
      ))}
    </section>
  );
}

function Alerts({ token }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    syncAlerts(token)
      .then(setOn)
      .catch((e) => setNote(e.message));
  }, [token]);

  const toggle = async () => {
    setBusy(true);
    setNote("");
    try {
      await (on ? disableAlerts(token) : enableAlerts(token));
      setOn(!on);
    } catch (e) {
      setNote(e.message);
    }
    setBusy(false);
  };

  return (
    <div className="alerts">
      {alertsSupported ? (
        <button
          className="ghost"
          aria-pressed={on}
          disabled={busy}
          onClick={toggle}
        >
          {on ? "🔔 Wicket alerts on" : "🔕 Turn on wicket alerts"}
        </button>
      ) : (
        <p className="muted small">
          Wicket alerts aren't supported here. On iPhone, add the app to your
          home screen first.
        </p>
      )}
      <p className="error" role="status">
        {note}
      </p>
    </div>
  );
}

const Skeleton = ({ rows = 3 }) => (
  <div className="skeleton" role="status">
    <span className="sr-only">Loading</span>
    {Array.from({ length: rows }, (_, i) => (
      <i key={i} />
    ))}
  </div>
);

const PHASES = {
  first_innings: "1st innings",
  innings_break: "Innings break",
  second_innings: "2nd innings",
  match_break: "Match over",
};
const ballLabel = (b) => (b.wicket?.isWicket ? "W" : b.runs.total);

function NextMatch({ at }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left =
    Math.max(Math.ceil((new Date(at).getTime() - now) / 1000), 0) || 0;
  return (
    <p className="muted">
      {left > 0
        ? `Next match starts automatically in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
        : "Next match is starting…"}
    </p>
  );
}

function Scoreboard({ match, balls, loading, autoRestart }) {
  if (!match) {
    return (
      <section className="score" aria-label="Scoreboard">
        {loading ? (
          <Skeleton />
        ) : (
          <p className="muted">
            No match to show yet. The scorecard appears here when one starts.
          </p>
        )}
      </section>
    );
  }
  const { home, away } = match.teams;
  const batting = match.currentInnings === 1 ? home : away;
  const need =
    match.phase === "second_innings" ? match.target - match.score.runs : null;
  const left = match.totalOvers * 6 - match.score.legalBalls;
  const recent = balls
    .filter(
      (b) => b.cycle === match.cycle && b.innings === match.currentInnings,
    )
    .slice(0, 8)
    .reverse();

  return (
    <section className="score" aria-label="Scoreboard">
      <div className="teams">
        <span className="team csk">{home.shortName}</span> vs{" "}
        <span className="team mi">{away.shortName}</span>
        <em>
          {match.stopped ? "Stopped" : PHASES[match.phase]} · Match{" "}
          {match.cycle}
        </em>
      </div>
      <div className="runs">
        {/* The key restarts the animation whenever the score changes. */}
        <span
          className="pop"
          key={`${match.score.runs}-${match.score.wickets}`}
        >
          {batting.shortName} {match.score.runs}/{match.score.wickets}
        </span>
        <small>
          ({match.score.overs} ov) · RR{" "}
          {(match.score.legalBalls
            ? (match.score.runs * 6) / match.score.legalBalls
            : 0
          ).toFixed(2)}
        </small>
      </div>
      <p>
        {match.result ||
          (need !== null
            ? `${away.shortName} need ${Math.max(need, 0)} from ${left} balls`
            : match.phase === "innings_break"
              ? `Target ${match.target}`
              : `${home.shortName} batting first`)}
      </p>
      {match.phase === "match_break" &&
        !match.stopped &&
        (match.startRequested ? (
          <p className="muted">Next match is starting…</p>
        ) : autoRestart ? (
          <NextMatch at={match.nextActionAt} />
        ) : (
          <p className="muted">
            Waiting for the admin to start the next match.
          </p>
        ))}
      <div className="balls" role="group" aria-label="Recent balls">
        {recent.map((b) => (
          <span
            key={b.seq}
            role="img"
            aria-label={b.wicket?.isWicket ? "wicket" : `${b.runs.total} runs`}
            className={
              b.wicket?.isWicket ? "w" : b.runs.total >= 4 ? "big" : ""
            }
          >
            {ballLabel(b)}
          </span>
        ))}
      </div>
    </section>
  );
}

function Admin({ match, call }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!match) return null;
  const finished = match.phase === "match_break" || match.status !== "live";
  const canStart = match.stopped || (finished && !match.startRequested);
  const canStop = !match.stopped && !finished;

  const control = async (action) => {
    setBusy(true);
    try {
      setNote(
        (
          await call(
            `/api/admin/match/${action}`,
            {},
          )
        ).message,
      );
    } catch (e) {
      setNote(e.message);
    }
    setBusy(false);
  };

  return (
    <section className="card admin">
      <h2>Admin match control</h2>
      <div className="row">
        <button disabled={busy || !canStart} onClick={() => control("start")}>
          Start match
        </button>
        <button
          className="stop"
          disabled={busy || !canStop}
          onClick={() => control("stop")}
        >
          Stop match
        </button>
      </div>
      {note && <p className="muted">{note}</p>}
    </section>
  );
}

function Leaderboard({ cycle, phase, over }) {
  const [rows, setRows] = useState(() => readStore("krikbuzz-board"));
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // Settlement runs just after the match ends, so look again shortly.
    const load = () =>
      api("/api/matches/demo/leaderboard")
        .then((d) => {
          setRows(d.leaderboard);
          writeStore("krikbuzz-board", d.leaderboard);
          setError("");
        })
        .catch((e) => setError(e.message));
    load();
    const timer = setTimeout(load, 3000);
    return () => clearTimeout(timer);
  }, [cycle, phase, over, attempt]);

  return (
    <section className="card">
      <h2>Leaderboard</h2>
      {!rows && !error && <Skeleton />}
      {error && (
        <>
          <p className="error">Couldn't refresh the leaderboard. {error}</p>
          <button className="ghost" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </>
      )}
      {rows?.length === 0 && (
        <p className="muted">No points yet. Make a prediction.</p>
      )}
      <ol className="board">
        {rows?.map((r) => (
          <li key={r.rank}>
            <span>
              {r.rank}. {r.username}
            </span>
            <b>{r.totalPoints}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Commentary({ lines, balls, loading }) {
  const text = new Map(lines.map((l) => [l.seq, l.text]));
  return (
    <section className="card feed">
      <h2>Commentary</h2>
      {loading && <Skeleton rows={5} />}
      <ul tabIndex={0} aria-label="Ball by ball commentary">
        {balls.map((b) => (
          <li key={b.seq}>
            <span className={b.wicket?.isWicket ? "tag w" : "tag"}>
              {ballLabel(b)}
            </span>
            {text.get(b.seq) ||
              `${b.over}.${b.ball} ${b.bowler} to ${b.batsman}`}
          </li>
        ))}
      </ul>
      {!loading && balls.length === 0 && (
        <p className="muted">Waiting for the next ball…</p>
      )}
    </section>
  );
}

function Chat({ live, signedIn, me, expired }) {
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
        <p className="muted" role="status">
          {expired ? "Your session ended. Please " : "Please "}
          <a href="#/login">log in</a> to read and send messages.
        </p>
      ) : (
        <>
          {!live.historyLoaded && live.online && <Skeleton />}
          {!live.online && (
            <p className="muted">Chat is offline. Reconnecting…</p>
          )}
          {live.online && live.historyLoaded && live.messages.length === 0 && (
            <p className="muted">No messages yet. Start the cheering.</p>
          )}
          <div role="log" aria-label="Chat messages">
            <ul ref={list} tabIndex={0}>
              {live.messages.map((m) => (
                <li key={m.id} className={m.senderId === me ? "mine" : ""}>
                  <b>{m.username}</b> {m.message}
                </li>
              ))}
            </ul>
          </div>
          {live.chatError && (
            <p className="error" role="alert">
              {live.chatError}
            </p>
          )}
          <form className="row" onSubmit={send}>
            <input
              value={text}
              maxLength={500}
              placeholder="Cheer for your team"
              aria-label="Chat message"
              onChange={(e) => setText(e.target.value)}
            />
            <button disabled={!live.online || !text.trim()}>Send</button>
          </form>
        </>
      )}
    </section>
  );
}
