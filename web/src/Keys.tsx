import { useState } from "react";
import type { ProviderId } from "../../agent/src/protocol.ts";
import { send } from "./host.ts";

const PROVIDERS: { id: ProviderId; name: string; placeholder: string }[] = [
  { id: "anthropic", name: "Anthropic", placeholder: "sk-ant-…" },
  { id: "openrouter", name: "OpenRouter", placeholder: "sk-or-…" },
];

export function Keys({ configured, onSaved }: { configured: ProviderId[]; onSaved: () => void }) {
  return (
    <main className="page keys">
      <h1>API keys</h1>
      <p>Add a key for one of the providers. It is stored on this computer only, and usage is billed to your account.</p>
      {PROVIDERS.map((provider) => (
        <KeyForm key={provider.id} {...provider} saved={configured.includes(provider.id)} onSaved={onSaved} />
      ))}
    </main>
  );
}

function KeyForm(props: { id: ProviderId; name: string; placeholder: string; saved: boolean; onSaved: () => void }) {
  const [key, setKey] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send({ type: "set_key", provider: props.id, key });
        setKey("");
        props.onSaved();
      }}
    >
      <label htmlFor={props.id}>
        {props.name} {props.saved && <small>saved</small>}
      </label>
      <div className="row">
        <input
          id={props.id}
          type="password"
          autoComplete="off"
          placeholder={props.placeholder}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <button type="submit" className="primary" disabled={!key.trim()}>
          Save
        </button>
        {props.saved && (
          <button type="button" onClick={() => send({ type: "remove_key", provider: props.id })}>
            Remove
          </button>
        )}
      </div>
    </form>
  );
}
