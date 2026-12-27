import type { ApprovalDecision } from "./protocol.ts";

/**
 * User decisions about tool calls that need permission. "session" allows the
 * remaining calls of one conversation; it is held in memory only, so a new
 * conversation or a restart asks again.
 */
export class Approvals {
  private readonly waiting = new Map<string, (decision: ApprovalDecision) => void>();
  private allowedForSession = false;
  private readonly onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  get pending(): string[] {
    return [...this.waiting.keys()];
  }

  /** Resolves to true when the call may run. An aborted run counts as a refusal. */
  async request(toolCallId: string, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    if (this.allowedForSession) return true;
    const decision = await new Promise<ApprovalDecision>((resolve) => {
      const onAbort = () => this.decide(toolCallId, "deny");
      this.waiting.set(toolCallId, (value) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      this.onChange();
    });
    return decision !== "deny";
  }

  decide(toolCallId: string, decision: ApprovalDecision): void {
    const resolve = this.waiting.get(toolCallId);
    if (!resolve) return;
    this.waiting.delete(toolCallId);
    if (decision === "session") this.allowedForSession = true;
    resolve(decision);
    this.onChange();
  }

  reset(): void {
    for (const id of this.pending) this.decide(id, "deny");
    this.allowedForSession = false;
  }
}
