import { useEffect, useRef } from "react";
import { API_BASE_URL, invalidateApiCache } from "../api/client";

export interface RealtimeEvent {
  type: string;
  group_id?: string | null;
  payload?: string;
}

type Listener = (event: RealtimeEvent) => void;

const listeners = new Set<Listener>();
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let dispatchJitterTimer: ReturnType<typeof setTimeout> | null = null;
let pendingEvent: RealtimeEvent | null = null;
let lastVisibilitySync = 0;

function dispatchEvent(event: RealtimeEvent) {
  if (event.type === "CONNECTED") {
    listeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // Isolate listener errors
      }
    });
    return;
  }

  invalidateApiCache();
  pendingEvent = event;
  if (dispatchJitterTimer) return;

  // Stagger concurrent client refreshes by 80-330ms to prevent thundering-herd spikes on 0.1 CPU
  const jitterMs = 80 + Math.floor(Math.random() * 250);
  dispatchJitterTimer = setTimeout(() => {
    dispatchJitterTimer = null;
    const ev = pendingEvent;
    pendingEvent = null;
    if (!ev) return;
    listeners.forEach((listener) => {
      try {
        listener(ev);
      } catch {
        // Isolate listener errors
      }
    });
  }, jitterMs);
}

export function startRealtimeStream() {
  if (eventSource) return;

  const connect = () => {
    if (eventSource) return;
    try {
      const es = new EventSource(`${API_BASE_URL}/notifications/stream`, {
        withCredentials: true,
      });

      es.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as RealtimeEvent;
          dispatchEvent(parsed);
        } catch {
          // Ignore malformed keepalive/comments
        }
      };

      es.onerror = () => {
        es.close();
        if (eventSource === es) {
          eventSource = null;
        }
        if (!reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (listeners.size > 0) {
              connect();
            }
          }, 3000);
        }
      };

      eventSource = es;
    } catch {
      // Fallback handled by visibility/focus sync
    }
  };

  connect();
}

export function stopRealtimeStream() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

// Re-sync when user returns to tab (safety net if SSE missed an event while backgrounded)
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && listeners.size > 0) {
      const now = Date.now();
      if (now - lastVisibilitySync > 3000) {
        lastVisibilitySync = now;
        dispatchEvent({ type: "SYNC" });
      }
    }
  });
}

export function useRealtimeSync(onEvent: (event: RealtimeEvent) => void, enabled = true) {
  const callbackRef = useRef(onEvent);

  useEffect(() => {
    callbackRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled) return;

    const handler: Listener = (event) => {
      callbackRef.current(event);
    };
    listeners.add(handler);
    startRealtimeStream();

    return () => {
      listeners.delete(handler);
      if (listeners.size === 0) {
        stopRealtimeStream();
      }
    };
  }, [enabled]);
}
