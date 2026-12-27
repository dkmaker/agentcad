import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { ThreadItem, ThreadPart } from "./protocol.ts";

type SessionMessage = AgentSession["messages"][number];

function textOf(content: string | readonly { type: string }[]): string {
  if (typeof content === "string") return content;
  return content
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

/**
 * Turns Pi's transcript into the chat's messages. Everything the assistant does
 * between two user messages becomes one item, with each tool result attached to
 * the call it answers. Item ids start with the chat's id, so they differ between chats.
 */
export function toThread(chatId: string, messages: readonly SessionMessage[]): ThreadItem[] {
  const items: ThreadItem[] = [];
  const calls = new Map<string, Extract<ThreadPart, { type: "tool-call" }>>();

  messages.forEach((message, index) => {
    const id = `${chatId}:${index}`;
    if (message.role === "user") {
      items.push({ id, role: "user", content: [{ type: "text", text: textOf(message.content) }] });
      return;
    }
    if (message.role === "toolResult") {
      const call = calls.get(message.toolCallId);
      if (call) {
        call.result = textOf(message.content);
        call.isError = message.isError;
      }
      return;
    }
    if (message.role !== "assistant") return;

    let item = items.at(-1);
    if (item?.role !== "assistant") {
      item = { id, role: "assistant", content: [] };
      items.push(item);
    }
    for (const part of message.content) {
      if (part.type === "text") item.content.push({ type: "text", text: part.text });
      else if (part.type === "thinking" && part.thinking) item.content.push({ type: "reasoning", text: part.thinking });
      else if (part.type === "toolCall") {
        const call = {
          type: "tool-call" as const,
          toolCallId: part.id,
          toolName: part.name,
          args: { ...part.arguments },
        };
        calls.set(part.id, call);
        item.content.push(call);
      }
    }
  });
  return items;
}
