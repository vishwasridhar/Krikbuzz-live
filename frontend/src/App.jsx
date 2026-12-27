import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { useChat } from "./useChat.js";
import Login from "./Login.jsx";
import LiveScores from "./LiveScores.jsx";
import RealExtras from "./RealExtras.jsx";
import { readStore, writeStore } from "./store.js";
import {
  alertsSupported,
  syncAlerts,
  enableAlerts,
  disableAlerts,
} from "./alerts.js";

// Remove match data that earlier versions saved in this browser.
writeStore("krikbuzz-scorecard", null);
writeStore("krikbuzz-board", null);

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
  const live = useChat(token, () => {
    setExpired(true);
    saveSession(null);
  });

  const saveSession = (value) => {
    writeStore("krikbuzz-session", value);
    if (value) setExpired(false);
    setSession(value);
  };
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
        onDone={(value) => {
          saveSession(value);
          window.location.hash = "#/";
        }}
      />
    );
  }

  const { online } = live;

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
            {online ? "Live" : "Connecting"}
          </span>
          {!session && (
            <a className="button" href="#/login">
              Log in
            </a>
          )}
          {session && (
            <>
              <b className="who">{session.user.name}</b>
              <button className="ghost" onClick={logOut}>
                Log out
              </button>
            </>
          )}
        </div>
      </header>
      <main id="content" tabIndex={-1}>
        <LiveScores
          extra={(m) => (
            <RealExtras key={m.id} match={m} signedIn={Boolean(session)} call={call} />
          )}
        />
        {session && <Alerts token={token} />}
        <Chat
          live={live}
          signedIn={Boolean(session)}
          me={session?.user.id}
          expired={expired}
        />
      </main>
    </>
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
