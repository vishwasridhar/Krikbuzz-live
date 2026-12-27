import { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import Ask from "./Ask.jsx";

const LABEL = { pending: "Waiting", settled: "Done", void: "Not counted" };

// Predictions, leaderboard, summary and Ask for one real match.
export default function RealExtras({ match, signedIn, call }) {
  const root = `/api/real/${match.id}`;
  const [state, setState] = useState(null);
  const [mine, setMine] = useState([]);
  const [board, setBoard] = useState([]);
  const [summary, setSummary] = useState(null);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    api(`${root}/state`).then(setState).catch((e) => setNote(e.message));
    api(`${root}/summary`).then(setSummary).catch(() => {});
    if (signedIn) await call(`${root}/mine`).then((d) => setMine(d.predictions)).catch(() => {});
    api("/api/real/leaderboard").then((d) => setBoard(d.leaderboard)).catch(() => {});
    // `call` changes on every render, so it is left out on purpose.
  }, [root, signedIn]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [load]);

  const predict = async (body) => {
    try {
      setNote((await call(`${root}/predict`, body)).message);
    } catch (e) {
      setNote(e.message);
    }
    load();
  };

  const next = state?.nextOver;
  return (
    <div className="grid" style={{ marginBottom: 16 }}>
      <div className="col">
        <section className="card">
          <h2>Predict</h2>
          {!signedIn && (
            <p className="muted">
              <a href="#/login">Log in</a> to predict.
            </p>
          )}
          {signedIn && state && (
            <>
              <p>{state.winnerOpen ? "Who will win?" : "Winner predictions are closed"}</p>
              {state.winnerOpen && (
                <div className="row" style={{ flexWrap: "wrap" }}>
                  {state.teams.map((t) => (
                    <button key={t} onClick={() => predict({ kind: "winner", pick: t })}>
                      {t}
                    </button>
                  ))}
                </div>
              )}
              <p>{next ? `Runs in over ${next.over}?` : "No over to predict right now"}</p>
              {next && (
                <div className="row">
                  {["0-5", "6-10", "11+"].map((r) => (
                    <button key={r} onClick={() => predict({ kind: "over", pick: r, over: next.over })}>
                      {r}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          <p className="muted small" role="status">
            {note}
          </p>
          <ul>
            {mine.map((p) => (
              <li key={p._id} className="small">
                {p.kind === "winner" ? "Winner" : `Over ${p.key.split(":")[1]}`}: {p.pick} · {LABEL[p.status]}
                {p.status === "settled" && ` · ${p.points} pts`}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="col">
        <section className="card">
          <h2>Match summary</h2>
          <p>{summary?.summary || "Loading…"}</p>
          {summary && <p className="muted small">{summary.source === "ai" ? "Written by AI" : "Automatic summary"}</p>}
        </section>
        {signedIn && <Ask call={call} path={`${root}/ask`} body={{}} />}
      </div>
      <div className="col">
        <section className="card">
          <h2>Leaderboard</h2>
          {board.length === 0 && <p className="muted">No points yet. Make a prediction.</p>}
          <ol className="board">
            {board.map((r) => (
              <li key={r.rank}>
                <span>
                  {r.rank}. {r.username}
                </span>
                <b>{r.totalPoints}</b>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
