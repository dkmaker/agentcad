import type { ChatSummary } from "../../agent/src/protocol.ts";
import { send, useHost } from "./host.ts";

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function History({ onOpened }: { onOpened: () => void }) {
  const { chats } = useHost();
  const linked = chats?.chats.filter((chat) => chat.linked) ?? [];
  const unlinked = chats?.chats.filter((chat) => !chat.linked) ?? [];
  const list = (items: ChatSummary[]) => (
    <ul>
      {items.map((chat) => (
        <li key={chat.id}>
          <button
            type="button"
            aria-current={chat.id === chats?.current}
            onClick={() => {
              if (chat.id !== chats?.current) send({ type: "open_chat", id: chat.id });
              onOpened();
            }}
          >
            {chat.title}
            <small>{DATE.format(new Date(chat.modified))}</small>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <main className="page history">
      {chats?.document && (
        <>
          <h1>Chats for {chats.document}</h1>
          {linked.length > 0 ? list(linked) : <p>No saved chats for this document yet.</p>}
        </>
      )}
      {(unlinked.length > 0 || !chats?.document) && (
        <>
          <h1>Chats without a document</h1>
          {unlinked.length > 0 ? list(unlinked) : <p>None. Open a document to see its chats.</p>}
        </>
      )}
    </main>
  );
}
