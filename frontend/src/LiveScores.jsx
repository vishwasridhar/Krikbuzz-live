import { useEffect, useState } from "react";
import { api, API_URL } from "./api.js";

const score = (t) =>
  `${t.name} ${t.innings.map((i) => `${i.runs}/${i.wickets} (${i.overs})`).join(" & ")}`;

// Fetch a path again every `ms`, keeping the last good answer on failure.
function usePoll(path, ms) {
  const [state, setState] = useState({ path: null, data: null, error: "" });
  useEffect(() => {
    if (!path) return;
    let timer;
    let active = true;
    const load = async () => {
      try {
        const data = await api(path);
        if (active) setState({ path, data, error: "" });
      } catch (e) {
        const error = `${e.message} (${API_URL})`;
        if (active) setState((old) => ({ path, data: old.path === path ? old.data : null, error }));
      }
      if (active) timer = setTimeout(load, ms);
    };
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, ms]);
  return state.path === path ? state : { data: null, error: "" };
}

const tag = (c) =>
  c.events.includes("wicket") ? "W" : c.events.includes("six") ? "6" : c.events.includes("four") ? "4" : "•";
const tone = (label) => (label === "W" ? "w" : label === "6" || label === "4" ? "big" : "");
const clean = (text) => (text || "").replace(/<[^>]*>/g, "").replace(/\\n/g, " ");

export default function LiveScores({ extra }) {
  const list = usePoll("/api/live-scores", 15000);
  const [picked, setPicked] = useState(null);
  const matches = list.data?.matches ?? [];
  const match = matches.find((m) => m.id === picked) ?? matches[0];
  const detail = usePoll(match ? `/api/live-scores/${match.id}` : null, 10000);

  if (!match) {
    return (
      <section className="card">
        <p className="muted">
          {list.data ? "No live matches right now." : list.error || "Loading live scores…"}
        </p>
      </section>
    );
  }

  const live = detail.data?.live;
  const batters = [live?.striker, live?.non_striker].filter(Boolean);
  const recent = (live?.recent_balls || "").split(/\s+/).filter((b) => b && b !== "|").slice(-8);

  return (
    <>
      <div className="row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        {matches.map((m) => (
          <button key={m.id} className={m.id === match.id ? "" : "ghost"} onClick={() => setPicked(m.id)}>
            {m.team1.name} vs {m.team2.name}
          </button>
        ))}
      </div>

      <section className="score" aria-label="Scoreboard">
        <p className="muted small">
          {match.series} · {match.title}
        </p>
        <div className="runs">
          <span>{score(match.team1)}</span>
        </div>
        <div className="runs">
          <span>{score(match.team2)}</span>
        </div>
        <p>{live?.status || match.status}</p>
        {batters.length > 0 && (
          <p>{batters.map((b) => `${b.name} ${b.runs} (${b.balls})`).join(" · ")}</p>
        )}
        {live?.bowler && (
          <p className="muted">
            {live.bowler.name} {live.bowler.wickets}/{live.bowler.runs} ({live.bowler.overs} ov)
          </p>
        )}
        <div className="balls" role="group" aria-label="Recent balls">
          {recent.map((b, i) => (
            <span key={i} className={b === "W" ? "w" : b === "4" || b === "6" ? "big" : ""}>
              {b}
            </span>
          ))}
        </div>
        {(list.error || list.data?.stale) && (
          <p className="muted small">Scores may be out of date. Retrying…</p>
        )}
      </section>

      {extra?.(match)}

      <section className="card feed" style={{ marginBottom: 16 }}>
        <h2>Ball by ball</h2>
        {!detail.data && <p className="muted">{detail.error || "Loading commentary…"}</p>}
        {detail.data?.commentary.length === 0 && <p className="muted">No commentary yet.</p>}
        <ul tabIndex={0} aria-label="Ball by ball commentary">
          {detail.data?.commentary.map((c, i) => (
            <li key={`${c.time}-${i}`}>
              <span className={`tag ${tone(tag(c))}`}>{tag(c)}</span>
              <span>
                {c.over != null && <b>{c.over} </b>}
                {clean(c.text)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
