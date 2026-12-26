import { useState } from "react";

// Predict the runs in the next over. The server decides whether it is still open.
export default function OverPredict({ call, match }) {
  const [message, setMessage] = useState("");
  const atBreak = match.phase === "innings_break";
  const innings = atBreak ? 2 : match.currentInnings;
  // The next over that has not started (over numbers start at 0).
  const over = atBreak ? 0 : Math.ceil(match.score.legalBalls / 6);
  const open = match.status === "live" && over < match.totalOvers;

  const predict = async (bucket) => {
    try {
      await call(
        `https://krikbuzz-live-qqen.onrender.com/api/matches/${match.matchId}/predictions`,
        { innings, over, bucket },
      );
      setMessage(`Saved: ${bucket} runs in over ${over + 1}.`);
    } catch (e) {
      setMessage(e.message);
    }
  };

  return (
    <section className="card" aria-labelledby="over-predict">
      <h2 id="over-predict">
        {open ? `Runs in over ${over + 1}?` : "Over predictions are closed"}
      </h2>
      {open && (
        <div className="row">
          {["0-5", "6-10", "11+"].map((bucket) => (
            <button key={bucket} type="button" onClick={() => predict(bucket)}>
              {bucket}
            </button>
          ))}
        </div>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
