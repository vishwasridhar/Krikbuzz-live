import { useCallback, useEffect, useRef, useState } from "react";
import { WS_URL } from "./api.js";

const ROOM = "lounge";
const byId = (list) => [...new Map(list.map((m) => [m.id, m])).values()];

// Fan chat over the WebSocket.
export function useChat(token, onSessionExpired) {
  const [messages, setMessages] = useState([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [chatError, setChatError] = useState("");
  const [online, setOnline] = useState(false);
  const socket = useRef(null);

  useEffect(() => {
    let stopped = false;
    let retry;

    const connect = () => {
      const ws = new WebSocket(`${WS_URL}?matchId=${ROOM}`);
      socket.current = ws;
      ws.onopen = () => {
        setOnline(true);
        if (token) ws.send(JSON.stringify({ type: "auth", token }));
      };
      ws.onmessage = (event) => {
        const { type, data } = JSON.parse(event.data);
        if (type === "chat_history") {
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
  }, [token]);

  const sendChat = useCallback((message) => {
    if (socket.current?.readyState !== WebSocket.OPEN) {
      setChatError("Reconnecting, try again.");
      return false;
    }
    setChatError("");
    socket.current.send(JSON.stringify({ type: "chat_send", message }));
    return true;
  }, []);

  return { messages, historyLoaded, chatError, online, sendChat };
}
