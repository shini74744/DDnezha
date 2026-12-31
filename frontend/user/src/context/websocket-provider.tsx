import type React from "react";
import { useScopedState } from "@/hooks/use-scoped-state";
import { LoginClientContext, useLoginClient, useLoginUser } from "@/hooks/use-login-user";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { announceSessionEnded, onSessionEnded } from "../../../shared/session-ended";
import { cancelSessionRenewal, readCookie, sessionIdentity, SESSION_EXPIRED_EVENT, watchBrowserSession, type SessionExpiry } from "../../../shared/session-renewal";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NezhaWebsocketResponse } from "@/types/nezha-api";
import {
	WebSocketContext,
	type WebSocketContextType,
} from "./websocket-context";

interface WebSocketProviderProps {
	url: string;
	children: React.ReactNode;
	authenticated?: boolean;
 viewerId?: number;
 onSessionClosed?: (socketIdentity: string) => void;
}

type RawNezhaWebsocketResponse = Omit<
	Partial<NezhaWebsocketResponse>,
	"servers"
> & {
	servers?: unknown;
};

function normalizeWebSocketResponse(data: unknown): NezhaWebsocketResponse {
	if (!data || typeof data !== "object" || Array.isArray(data)) {
		throw new TypeError("WebSocket message must be an object");
	}

	const response = data as RawNezhaWebsocketResponse;
	if (typeof response.now !== "number" || !Number.isFinite(response.now)) {
		throw new TypeError("WebSocket message must include a finite now value");
	}

	return {
		...response,
		now: response.now,
		servers: Array.isArray(response.servers) ? response.servers : [],
	};
}

// Share the existing login query; ordinary hiding applies only to anonymous visitors.
export function AuthenticatedWebSocketProvider(props: Omit<WebSocketProviderProps, "authenticated">) {
 const { isLogin, viewer } = useLoginUser();
 const loginClient = useLoginClient();
 const clearViewer = useCallback((token: string, broadcast = true) => {
  if (readCookie("nz-jwt") !== token) return;
  const filter = { queryKey: ["login-user"], exact: true };
  void loginClient.cancelQueries(filter);
  cancelSessionRenewal();
  if (token) document.cookie = "nz-jwt=; Max-Age=0; Path=/; SameSite=Lax";
  loginClient.setQueryData(filter.queryKey, null);
  if (broadcast) announceSessionEnded();
 }, [loginClient]);
 const verifySession = useCallback((socketIdentity: string) => {
  const token = readCookie("nz-jwt");
  // A delayed close from a previous login must never sign out the new viewer.
  if (token && sessionIdentity(token) !== socketIdentity) {
   void loginClient.invalidateQueries({ queryKey: ["login-user"], exact: true });
   return;
  }
  clearViewer(token);
 }, [clearViewer, loginClient]);
 // A new viewer gets a new data cache and socket. Old responses, chart history,
 // and the guest's earlier "show hidden" choice cannot cross this boundary.

 useEffect(() => {
  const off = onSessionEnded(() => {
   if (!readCookie("nz-jwt")) clearViewer("", false);
   else void loginClient.invalidateQueries({ queryKey: ["login-user"], exact: true });
  });
  const expired = (event: Event) => {
   const detail = (event as CustomEvent<SessionExpiry | undefined>).detail;
   if (detail) clearViewer(detail.token);
  };
  window.addEventListener(SESSION_EXPIRED_EVENT, expired);
  const stop = isLogin ? watchBrowserSession(clearViewer) : undefined;
  return () => {
   off();
   stop?.();
   window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  };
 }, [clearViewer, loginClient, isLogin]);
 return <LoginClientContext.Provider value={loginClient}>
  <ViewerCache key={viewer}>
   <WebSocketProvider key={viewer} {...props} authenticated={isLogin} viewerId={viewer} onSessionClosed={verifySession} />
  </ViewerCache>
 </LoginClientContext.Provider>;
}

function ViewerCache({ children }: { children: React.ReactNode }) {
 const [client] = useState(() => new QueryClient());
 return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export const WebSocketProvider: React.FC<WebSocketProviderProps> = ({
 url,
 children,
 authenticated = false,
 viewerId,
 onSessionClosed,
}) => {
 // Rotate the socket and its snapshots together, without re-mounting consumers.
 const scope = JSON.stringify([url, viewerId]);
 const [lastData, setLastData] = useScopedState<NezhaWebsocketResponse | null>(scope, null);
 const [messageHistory, setMessageHistory] = useScopedState<NezhaWebsocketResponse[]>(scope, []);
	// A page-session display preference only; never persisted as authorization.
	const [showDisplayHidden, setShowDisplayHidden] = useScopedState(JSON.stringify([scope, authenticated]), false);
	const inventoryData = useMemo(() => lastData ? {...lastData, servers: lastData.servers.filter(server => authenticated || showDisplayHidden || !server.hide_for_display)} : null, [lastData, showDisplayHidden, authenticated]);
	const displayHiddenCount = lastData?.servers.filter(server => server.hide_for_display).length ?? 0;
	const [connected, setConnected] = useState(false);
	const [needReconnect, setNeedReconnect] = useState(false);
 const ws = useRef<WebSocket | null>(null);
 const reconnectTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
 const reconnectAttempts = useRef(0);
 const isConnecting = useRef(false);
 const active = useRef(false);
 const lastRecovery = useRef(-Infinity);
 const lastMessageAt = useRef(0);
 const paused = useRef(false);
 const disconnectStalled = useRef<(() => void) | null>(null);

 const cleanup = useCallback(() => {
  const socket = ws.current;
  ws.current = null;
  disconnectStalled.current = null;
  isConnecting.current = false;
  if (socket) {
   socket.onopen = socket.onclose = socket.onmessage = socket.onerror = null;
   if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
  }
  if (reconnectTimeout.current !== null) clearTimeout(reconnectTimeout.current);
  reconnectTimeout.current = null;
  setConnected(false);
 }, []);

 const connect = useCallback(function connectSocket() {
  if (!active.current || isConnecting.current) return;
  cleanup();
  isConnecting.current = true;
  const scheduleRetry = () => {
   if (!active.current || reconnectTimeout.current !== null || reconnectAttempts.current >= 30) return;
   reconnectTimeout.current = setTimeout(() => {
    reconnectTimeout.current = null;
    reconnectAttempts.current++;
    connectSocket();
   }, 3000);
  };
  try {
   const wsUrl = new URL(url, window.location.origin);
   wsUrl.protocol = wsUrl.protocol.replace("http", "ws");
   const publicNotes = new Map<number, string>();
   const socketIdentity = sessionIdentity(readCookie("nz-jwt"));
   const socket = new WebSocket(wsUrl.toString());
   ws.current = socket;
   lastMessageAt.current = Date.now();
   const isCurrent = () => active.current && ws.current === socket;
   socket.onopen = () => {
    if (!isCurrent()) return;
    lastMessageAt.current = Date.now();
    setConnected(true);
    reconnectAttempts.current = 0;
    isConnecting.current = false;
   };
   const disconnected = () => {
    if (!isCurrent()) return;
    cleanup();
    scheduleRetry();
   };
   disconnectStalled.current = disconnected;
   socket.onclose = event => {
    if (isCurrent() && event?.code === 4001) onSessionClosed?.(socketIdentity);
    disconnected();
   };
   socket.onerror = disconnected;
   socket.onmessage = event => {
    if (!isCurrent()) return;
    try {
     if (typeof event.data !== "string") throw new Error("WebSocket message data must be a string");
     const newData = normalizeWebSocketResponse(JSON.parse(event.data));
     lastMessageAt.current = Date.now();
     if (newData.public_note_complete === true) publicNotes.clear();
     const visibleIds = new Set(newData.servers.map(server => server.id));
     for (const id of publicNotes.keys()) if (!visibleIds.has(id)) publicNotes.delete(id);
     newData.servers = newData.servers.map(server => {
      if (server.public_note !== undefined) publicNotes.set(server.id, server.public_note);
      return { ...server, public_note: publicNotes.get(server.id) ?? "" };
     });
     setLastData(newData);
     setMessageHistory(previous => [newData, ...previous].slice(0, 30));
    } catch (error) { console.error("Failed to parse WebSocket message:", error); }
   };
  } catch (error) {
   console.error("WebSocket connection error:", error);
   isConnecting.current = false;
   scheduleRetry();
  }
 }, [cleanup, url, onSessionClosed, setLastData, setMessageHistory]);

 const reconnect = useCallback(() => {
  if (!active.current) return;
  reconnectAttempts.current = 0;
  cleanup();
  reconnectTimeout.current = setTimeout(() => {
   reconnectTimeout.current = null;
   connect();
  }, 1000);
 }, [cleanup, connect]);

 useEffect(() => {
  active.current = true;
  paused.current = false;
  reconnectAttempts.current = 0;
  lastRecovery.current = -Infinity;
  setLastData(null);
  setMessageHistory([]);
  connect();
  const recover = () => {
   if (!active.current || paused.current || document.visibilityState === "hidden") return;
   const socket = ws.current;
   if (socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) {
    if (Date.now() - lastMessageAt.current >= 15000) disconnectStalled.current?.();
    return;
   }
   if (isConnecting.current || reconnectTimeout.current !== null) return;
   if (Date.now() - lastRecovery.current < 3000) return;
   lastRecovery.current = Date.now();
   reconnectAttempts.current = 0;
   connect();
  };
  // pagehide/pageshow covers bfcache; beforeunload can be cancelled by the user.
  const pause = () => {
   paused.current = true;
   cleanup();
   // A page restored again within the recovery cooldown has no live socket
   // or pending retry. Allow the next visible pageshow to reconnect once.
   lastRecovery.current = -Infinity;
  };
  const resume = () => { paused.current = false; recover(); };
  // Check the receipt of valid snapshots, not just the browser's OPEN flag.
  // Do not restart an exhausted retry sequence without a user/network event.
  const watchdog = window.setInterval(() => { if (ws.current) recover(); }, 5000);
  window.addEventListener("online", recover);
  window.addEventListener("focus", recover);
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", recover);
  window.addEventListener("pagehide", pause);
  return () => {
   active.current = false;
   cleanup();
   window.removeEventListener("online", recover);
   window.removeEventListener("focus", recover);
   window.removeEventListener("pageshow", resume);
   document.removeEventListener("visibilitychange", recover);
   window.clearInterval(watchdog);
   window.removeEventListener("pagehide", pause);
  };
 }, [cleanup, connect, setLastData, setMessageHistory]);

	const contextValue: WebSocketContextType = {
		inventoryData, showDisplayHidden, setShowDisplayHidden, displayHiddenCount,
		lastData,
		connected,
		messageHistory,
		reconnect,
		needReconnect,
		setNeedReconnect,
	};

	return (
		<WebSocketContext.Provider value={contextValue}>
			{children}
		</WebSocketContext.Provider>
	);
};
