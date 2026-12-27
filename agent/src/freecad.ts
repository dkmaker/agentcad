import type { ToolCancel, ToolRequest, ToolResult } from "./protocol.ts";

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** Sends tool requests to FreeCAD and matches the results to them. */
export class FreeCadBridge {
  private readonly pending = new Map<string, { resolve: (content: ToolContent[]) => void; reject: (error: Error) => void }>();
  private nextId = 1;
  private readonly send: (record: ToolRequest | ToolCancel) => void;
  /** Name of the document the tools work in; null means the active one. */
  document: string | null = null;

  constructor(send: (record: ToolRequest | ToolCancel) => void) {
    this.send = send;
  }

  /**
   * Runs a tool in FreeCAD. Aborting drops a request that waits for the user to leave a
   * dialog; a tool that is already running finishes, and its result is ignored.
   */
  call(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolContent[]> {
    signal?.throwIfAborted();
    const id = `t${this.nextId++}`;
    const result = new Promise<ToolContent[]>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ to: "freecad", type: "tool_request", id, tool, args, document: this.document });
    });
    const onAbort = () => {
      this.send({ to: "freecad", type: "tool_cancel", id });
      this.pending.get(id)?.reject(new Error("Stopped by the user."));
      this.pending.delete(id);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    return result.finally(() => signal?.removeEventListener("abort", onAbort));
  }

  handleResult(result: ToolResult): void {
    const waiter = this.pending.get(result.id);
    if (!waiter) return;
    this.pending.delete(result.id);
    if (!result.ok) {
      waiter.reject(new Error(result.error));
      return;
    }
    const content: ToolContent[] = [{ type: "text", text: result.text }];
    if (result.image) content.push({ type: "image", data: result.image, mimeType: "image/png" });
    waiter.resolve(content);
  }
}
