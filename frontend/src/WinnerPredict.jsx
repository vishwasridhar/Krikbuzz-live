import { useState } from "react";

// Predict the match winner. Closes when the second innings starts.
export default function WinnerPredict({ call, match }) {
  const [message, setMessage] = useState("");
  const open =
    match.status === "live" &&
    (match.phase === "first_innings" || match.phase === "innings_break");
  const teams = [match.teams.home.shortName, match.teams.away.shortName];

  const predict = async (predictedWinner) => {
    try {
      await call("https://krikbuzz-live-qqen.onrender.com/api/predictions", {
        matchId: match.matchId,
        predictedWinner,
      });
      setMessage(`Saved: ${predictedWinner} will win.`);
    } catch (e) {
      setMessage(e.message);
    }
  };

  return (
    <section className="card" aria-labelledby="winner-predict">
      <h2 id="winner-predict">
        {open ? "Who will win?" : "Winner predictions are closed"}
      </h2>
      {open && (
        <div className="row">
          {teams.map((team) => (
            <button key={team} type="button" onClick={() => predict(team)}>
              {team}
            </button>
          ))}
        </div>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
