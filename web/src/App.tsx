import { type AppendMessage, AssistantRuntimeProvider, useExternalStoreRuntime } from "@assistant-ui/react";
import { useState } from "react";
import type { ProviderId, ThreadItem } from "../../agent/src/protocol.ts";
import { History } from "./History.tsx";
import { clearError, send, useHost } from "./host.ts";
import { Keys } from "./Keys.tsx";
import { Thread } from "./Thread.tsx";

const NO_ITEMS: ThreadItem[] = [];

async function onNew(message: AppendMessage): Promise<void> {
  const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
  send({ type: "prompt", text });
}

async function onCancel(): Promise<void> {
  send({ type: "abort" });
}

export function App() {
  const { thread, config, chats, error } = useHost();
  const [openPage, setOpenPage] = useState<"chat" | "history" | "keys">("chat");
  const runtime = useExternalStoreRuntime<ThreadItem>({
    messages: thread?.items ?? NO_ITEMS,
    isRunning: thread?.isRunning ?? false,
    convertMessage: (item) => item,
    onNew,
    onCancel,
  });

  if (!config) return <p className="notice">Starting…</p>;
  const needsKey = config.configured.length === 0;
  const page = needsKey ? "keys" : openPage;
  const toggle = (target: "history" | "keys") => setOpenPage(page === target ? "chat" : target);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <header>
        <select
          aria-label="Model"
          disabled={needsKey || thread?.isRunning}
          value={config.current ? `${config.current.provider}:${config.current.id}` : ""}
          onChange={(event) => {
            const [provider, ...id] = event.target.value.split(":");
            send({ type: "set_model", provider: provider as ProviderId, id: id.join(":") });
          }}
        >
          {config.configured.map((provider) => (
            <optgroup key={provider} label={provider === "anthropic" ? "Anthropic" : "OpenRouter"}>
              {config.models
                .filter((model) => model.provider === provider)
                .map((model) => (
                  <option key={model.id} value={`${provider}:${model.id}`}>
                    {model.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <button type="button" aria-pressed={page === "keys"} disabled={needsKey} onClick={() => toggle("keys")}>
          Keys
        </button>
      </header>
      <nav>
        <span title={chats?.document ?? undefined}>{chats?.document ?? "No document"}</span>
        <button type="button" aria-pressed={page === "history"} disabled={needsKey} onClick={() => toggle("history")}>
          Chats
        </button>
        <button
          type="button"
          disabled={needsKey}
          onClick={() => {
            send({ type: "new_session" });
            setOpenPage("chat");
          }}
        >
          New chat
        </button>
      </nav>
      {error && (
        <div className="error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={clearError}>
            Dismiss
          </button>
        </div>
      )}
      {page === "keys" && <Keys configured={config.configured} onSaved={() => setOpenPage("chat")} />}
      {page === "history" && <History onOpened={() => setOpenPage("chat")} />}
      {page === "chat" && <Thread />}
    </AssistantRuntimeProvider>
  );
}
