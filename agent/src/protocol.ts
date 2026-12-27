/**
 * Records exchanged as JSON lines. FreeCAD owns both child processes and relays
 * between them: records with `to: "ui"` go to the web view, records with
 * `to: "freecad"` are tool requests that FreeCAD runs itself.
 */

export const PROVIDERS = ["anthropic", "openrouter"] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export type ApprovalDecision = "once" | "session" | "deny";

export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

export type ThreadPart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | {
      type: "tool-call";
      toolCallId: string;
      toolName: string;
      args: { readonly [key: string]: Json };
      result?: string;
      isError?: boolean;
    };

export interface ThreadItem {
  id: string;
  role: "user" | "assistant";
  content: ThreadPart[];
}

/** An open FreeCAD document. `uid` is stored in the file; `name` identifies it while it is open. */
export interface DocumentRef {
  uid: string;
  name: string;
  label: string;
}

export interface ChatSummary {
  id: string;
  title: string;
  /** ISO time of the last message. */
  modified: string;
  /** Whether the chat belongs to the document; the others belong to none. */
  linked: boolean;
}

export interface ModelChoice {
  provider: ProviderId;
  id: string;
  name: string;
}

/** Agent to UI. */
export type UiRecord =
  | {
      to: "ui";
      type: "thread";
      items: ThreadItem[];
      isRunning: boolean;
      /** Tool calls waiting for the user's decision. */
      pendingApprovals: string[];
    }
  | {
      to: "ui";
      type: "config";
      /** Models of the providers that have a key. */
      models: ModelChoice[];
      current: { provider: string; id: string } | null;
      configured: ProviderId[];
    }
  | {
      to: "ui";
      type: "chats";
      /** Label of the document the open chat belongs to. */
      document: string | null;
      current: string;
      chats: ChatSummary[];
    }
  /** The image a tool call returned. Sent once, because the thread is sent again for every change. */
  | { to: "ui"; type: "image"; toolCallId: string; src: string }
  | { to: "ui"; type: "error"; message: string };

/** Agent to FreeCAD. */
export interface ToolRequest {
  to: "freecad";
  type: "tool_request";
  id: string;
  tool: string;
  args: Record<string, unknown>;
  /** Name of the document the chat belongs to; null means the active one. */
  document: string | null;
}

/** Agent to FreeCAD: drop a request that has not started. */
export interface ToolCancel {
  to: "freecad";
  type: "tool_cancel";
  id: string;
}

/** UI to agent, relayed unchanged by FreeCAD. */
export type UiCommand =
  | { type: "ready" }
  | { type: "prompt"; text: string }
  | { type: "abort" }
  | { type: "new_session" }
  | { type: "open_chat"; id: string }
  | { type: "approval"; toolCallId: string; decision: ApprovalDecision }
  | { type: "set_key"; provider: ProviderId; key: string }
  | { type: "remove_key"; provider: ProviderId }
  | { type: "set_model"; provider: ProviderId; id: string };

/** FreeCAD to agent. */
export type ToolResult =
  | { type: "tool_result"; id: string; ok: true; text: string; /** PNG in base64. */ image?: string }
  | { type: "tool_result"; id: string; ok: false; error: string };

export interface DocumentChange {
  type: "document";
  /** The active document, or null when none is open. */
  document: DocumentRef | null;
}

export type AgentInput = UiCommand | ToolResult | DocumentChange;
export type AgentOutput = UiRecord | ToolRequest | ToolCancel;
