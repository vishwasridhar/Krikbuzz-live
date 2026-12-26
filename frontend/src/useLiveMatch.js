import { useCallback, useEffect, useRef, useState } from "react";
import { api, WS_URL } from "./api.js";
import { readStore, writeStore } from "./store.js";

const MATCH_ID = "demo";
const byId = (list) => [...new Map(list.map((m) => [m.id, m])).values()];
// Keeps newest first even when cached and replayed items are mixed.
const addBySeq = (list, item) =>
  [item, ...list.filter((x) => x.seq !== item.seq)].sort((a, b) => b.seq - a.seq).slice(0, 30);

// Scoreboard is polled (phase changes send no event); balls, commentary and
// chat arrive on the WebSocket. The last scorecard is saved for offline use.
export function useLiveMatch(token, onSessionExpired) {
  const [saved] = useState(() => readStore("krikbuzz-scorecard") || {});
  const [match, setMatch] = useState(saved.match || null);
  const [savedAt, setSavedAt] = useState(saved.at || null);
  const [fetched, setFetched] = useState(false);
  const [autoRestart, setAutoRestart] = useState(false);
  const [error, setError] = useState("");
  const [balls, setBalls] = useState(saved.balls || []);
  const [commentary, setCommentary] = useState(saved.commentary || []);
  const [summaries, setSummaries] = useState(saved.summaries || []);
  const [messages, setMessages] = useState([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [chatError, setChatError] = useState("");
  const [online, setOnline] = useState(false);
  const [wicket, setWicket] = useState(null);
  const socket = useRef(null);
  const lastSeq = useRef(null);
  // Balls up to this number are history and do not trigger animations.
  const baseline = useRef(0);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const data = await api("/api/matches");
        if (stopped) return;
        const found = data.matches.find((m) => m.matchId === MATCH_ID) || null;
        // Replay only the latest balls, never the whole history.
        if (found && lastSeq.current === null) {
          lastSeq.current = Math.max(found.lastSeq - 12, 0);
          baseline.current = found.lastSeq;
          // A reset database makes saved balls meaningless.
          setBalls((old) => old.filter((b) => b.seq <= found.lastSeq));
          setCommentary((old) => old.filter((c) => c.seq <= found.lastSeq));
        }
        setMatch(found);
        setAutoRestart(Boolean(data.autoRestart));
        setSavedAt(Date.now());
        setFetched(true);
        setError("");
      } catch (e) {
        if (!stopped) setError(e.message);
      }
    };
    load();
    const timer = setInterval(load, 3000);
    window.addEventListener("online", load);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("online", load);
    };
  }, []);

  useEffect(() => {
    if (fetched) writeStore("krikbuzz-scorecard", { match, balls, commentary, summaries, at: savedAt });
  }, [fetched, match, balls, commentary, summaries, savedAt]);

  // Late joiners get summaries here; the socket delivers new ones.
  useEffect(() => {
    api(`/api/summaries/${MATCH_ID}`)
      .then((d) => d.summaries && setSummaries(d.summaries))
      .catch(() => {});
  }, [match?.cycle, match?.phase]);

  const ready = fetched && match !== null;
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let retry;

    const connect = () => {
      const ws = new WebSocket(`${WS_URL}?matchId=${MATCH_ID}&since=${lastSeq.current}`);
      socket.current = ws;
      ws.onopen = () => {
        setOnline(true);
        if (token) ws.send(JSON.stringify({ type: "auth", token }));
      };
      ws.onmessage = (event) => {
        const { type, data } = JSON.parse(event.data);
        if (type === "ball") {
          lastSeq.current = Math.max(lastSeq.current, data.seq);
          if (data.wicket?.isWicket && data.seq > baseline.current) setWicket(data);
          setBalls((old) => addBySeq(old, data));
        } else if (type === "commentary") {
          setCommentary((old) => addBySeq(old, data));
        } else if (type === "summary") {
          setSummaries((old) =>
            [data, ...old.filter((s) => s.cycle !== data.cycle || s.innings !== data.innings)].slice(0, 2));
        } else if (type === "chat_history") {
          setHistoryLoaded(true);
          setMessages((old) => byId([...old, ...data.messages]).slice(-100));
        } else if (type === "chat_message") {
          setMessages((old) => byId([...old, data]).slice(-100));
        } else if (type === "chat_error") {
          // The saved login is no longer accepted: sign out instead of showing an error.
          if (data.code === "unauthorized") onSessionExpired();
          else setChatError(data.message);
        }
      };
      ws.onclose = () => {
        // A socket we replaced (login or logout) closes late: ignore it.
        if (stopped) return;
        setOnline(false);
        retry = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.current?.close();
      setOnline(false);
      setMessages([]);
      setHistoryLoaded(false);
      setChatError("");
    };
  }, [ready, token]);

  useEffect(() => {
    if (!wicket) return;
    const timer = setTimeout(() => setWicket(null), 2500);
    return () => clearTimeout(timer);
  }, [wicket]);

  const sendChat = useCallback((message) => {
    if (socket.current?.readyState !== WebSocket.OPEN) {
      setChatError("Reconnecting, try again.");
      return false;
    }
    setChatError("");
    socket.current.send(JSON.stringify({ type: "chat_send", message }));
    return true;
  }, []);

  return {
    match, fetched, error, savedAt, balls, commentary, messages, historyLoaded,
    chatError, online, wicket, sendChat, summaries, autoRestart,
  };
}
