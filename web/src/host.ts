import { useSyncExternalStore } from "react";
import type { UiCommand, UiRecord } from "../../agent/src/protocol.ts";

type Thread = Extract<UiRecord, { type: "thread" }>;
type Config = Extract<UiRecord, { type: "config" }>;
type Chats = Extract<UiRecord, { type: "chats" }>;

export interface HostState {
  thread: Thread | null;
  config: Config | null;
  chats: Chats | null;
  /** Image sources by tool call id. */
  images: Record<string, string>;
  error: string | null;
}

declare global {
  interface Window {
    /** Called by the web view with each record from the agent. */
    agentcad: { receive(record: UiRecord): void };
    webkit: { messageHandlers: { host: { postMessage(message: string): void } } };
  }
}

let state: HostState = { thread: null, config: null, chats: null, images: {}, error: null };
const listeners = new Set<() => void>();

function update(change: Partial<HostState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

export function send(command: UiCommand): void {
  if (command.type === "prompt" || command.type === "set_key") update({ error: null });
  window.webkit.messageHandlers.host.postMessage(JSON.stringify(command));
}

export function clearError(): void {
  update({ error: null });
}

export function useHost(): HostState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function connect(): void {
  window.agentcad = {
    receive(record) {
      if (record.type === "thread") update({ thread: record });
      else if (record.type === "config") update({ config: record });
      else if (record.type === "chats") update({ chats: record });
      else if (record.type === "image") update({ images: { ...state.images, [record.toolCallId]: record.src } });
      else update({ error: record.message });
    },
  };
  send({ type: "ready" });
}
