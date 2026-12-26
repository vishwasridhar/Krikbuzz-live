import { useEffect, useRef, useState } from "react";

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const VOICE_ERRORS = {
  "not-allowed": "Microphone is blocked. Allow it in your browser settings.",
  "no-speech": "I didn't hear anything. Try again.",
  "audio-capture": "No microphone found.",
  network: "Voice needs an internet connection.",
};

export default function Ask({ call }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const recognition = useRef(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      recognition.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const speak = (text) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  };

  const ask = async (text, aloud = false) => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setAnswer("");
    try {
      const data = await call(
        "https://krikbuzz-live-qqen.onrender.com/api/ask",
        { matchId: "demo", question: text },
      );
      if (!alive.current) return;
      setAnswer(data.answer);
      if (aloud) speak(data.answer);
    } catch (e) {
      setAnswer(e.message);
    }
    setBusy(false);
  };

  const listen = () => {
    if (listening) return recognition.current?.stop();
    window.speechSynthesis?.cancel();
    setVoiceError("");
    const session = new Recognition();
    session.lang = "en-IN";
    session.interimResults = false;
    session.onresult = (e) => {
      const heard = e.results[0][0].transcript.slice(0, 300);
      setQuestion(heard);
      ask(heard, true);
    };
    session.onerror = (e) => {
      if (e.error !== "aborted")
        setVoiceError(VOICE_ERRORS[e.error] || "Voice input failed.");
    };
    session.onend = () => setListening(false);
    recognition.current = session;
    try {
      session.start();
      setListening(true);
    } catch {
      setVoiceError("Voice input failed.");
    }
  };

  return (
    <section className="card" aria-labelledby="ask-title">
      <h2 id="ask-title">Ask the Match</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        <input
          value={question}
          maxLength={300}
          aria-label="Your question about the match"
          placeholder={listening ? "Listening…" : "Ask about this match"}
          onChange={(e) => setQuestion(e.target.value)}
        />
        {Recognition && (
          <button
            type="button"
            className={listening ? "mic on" : "mic"}
            onClick={listen}
            aria-pressed={listening}
            aria-label={listening ? "Stop listening" : "Ask by voice"}
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </button>
        )}
        <button disabled={busy}>Ask</button>
      </form>
      {!Recognition && (
        <p className="muted small">
          Voice input is not supported in this browser.
        </p>
      )}
      <div className="chips">
        {[
          "Who is winning?",
          "Current run rate?",
          "What happened in the last over?",
        ].map((q) => (
          <button
            key={q}
            className="ghost"
            disabled={busy}
            onClick={() => {
              setQuestion(q);
              ask(q);
            }}
          >
            {q}
          </button>
        ))}
      </div>
      {voiceError && (
        <p className="error" role="alert">
          {voiceError}
        </p>
      )}
      <div role="status">
        {busy && (
          <p className="muted typing">
            Checking the match<span>…</span>
          </p>
        )}
        {answer && <p className="answer">{answer}</p>}
      </div>
    </section>
  );
}
