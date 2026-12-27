import { useEffect, useState } from "react";
import { api } from "./api.js";

const score = (t) =>
  `${t.name} ${t.innings.map((i) => `${i.runs}/${i.wickets} (${i.overs})`).join(" & ")}`;

// Real-world scores. Renders nothing until the backend has data to show.
export default function LiveScores() {
  const [data, setData] = useState(null);

  useEffect(() => {
    let timer;
    let active = true;
    const load = async () => {
      try {
        const next = await api("/api/live-scores");
        if (active) setData(next);
      } catch {
        if (active) setData((old) => old && { ...old, stale: true });
      }
      if (active) timer = setTimeout(load, 15000);
    };
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  if (!data?.matches.length) return null;
  return (
    <section className="card" aria-label="Real-world live scores">
      <h2>Around the world</h2>
      {data.stale && (
        <p className="muted small">
          Last updated {new Date(data.updatedAt).toLocaleTimeString()}
        </p>
      )}
      {data.matches.slice(0, 5).map((m) => (
        <article key={m.id}>
          <p className="muted small">
            {m.series} · {m.title}
          </p>
          <p>
            <b>{score(m.team1)}</b> vs <b>{score(m.team2)}</b>
          </p>
          <p className="small">{m.status}</p>
        </article>
      ))}
    </section>
  );
}
