import { useCallback, useEffect, useRef, useState } from "react";
import { api, WS_URL } from "./api.js";

const MATCH_ID = "demo";
const byId = (list) => [...new Map(list.map((m) => [m.id, m])).values()];

// Scoreboard is polled (phase changes send no event); balls, commentary and
// chat arrive on the WebSocket.
export function useLiveMatch(token) {
  const [match, setMatch] = useState(null);
  const [error, setError] = useState("");
  const [balls, setBalls] = useState([]);
  const [commentary, setCommentary] = useState([]);
  const [messages, setMessages] = useState([]);
  const [chatError, setChatError] = useState("");
  const [online, setOnline] = useState(false);
  const socket = useRef(null);
  const lastSeq = useRef(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const data = await api("/api/matches");
        if (stopped) return;
        const found = data.matches.find((m) => m.matchId === MATCH_ID) || null;
        // Replay only the latest balls, never the whole history.
        if (found && lastSeq.current === null) lastSeq.current = Math.max(found.lastSeq - 12, 0);
        setMatch(found);
        setError("");
      } catch (e) {
        if (!stopped) setError(e.message);
      }
    };
    load();
    const timer = setInterval(load, 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  const ready = match !== null;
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
          setBalls((old) => [data, ...old.filter((b) => b.seq !== data.seq)].slice(0, 30));
        } else if (type === "commentary") {
          setCommentary((old) => [data, ...old.filter((c) => c.seq !== data.seq)].slice(0, 30));
        } else if (type === "chat_history") {
          setMessages((old) => byId([...old, ...data.messages]).slice(-100));
        } else if (type === "chat_message") {
          setMessages((old) => byId([...old, data]).slice(-100));
        } else if (type === "chat_error") {
          setChatError(data.message);
        }
      };
      ws.onclose = () => {
        setOnline(false);
        if (!stopped) retry = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.current?.close();
      setMessages([]);
    };
  }, [ready, token]);

  const sendChat = useCallback((message) => {
    if (socket.current?.readyState !== WebSocket.OPEN) {
      setChatError("Reconnecting, try again.");
      return false;
    }
    setChatError("");
    socket.current.send(JSON.stringify({ type: "chat_send", message }));
    return true;
  }, []);

  return { match, error, balls, commentary, messages, chatError, online, sendChat };
}
