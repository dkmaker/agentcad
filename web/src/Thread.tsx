import {
  AuiIf,
  ComposerPrimitive,
  MessagePrimitive,
  type ReasoningMessagePartProps,
  ThreadPrimitive,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { MarkdownTextPrimitive } from "@assistant-ui/react-markdown";
import remarkGfm from "remark-gfm";
import type { ApprovalDecision } from "../../agent/src/protocol.ts";
import { send, useHost } from "./host.ts";

const TOOL_NAMES: Record<string, string> = {
  get_document: "Read document",
  take_screenshot: "Screenshot",
  run_python: "Python",
};

export function Thread() {
  return (
    <ThreadPrimitive.Root className="thread">
      <ThreadPrimitive.Viewport className="viewport">
        <AuiIf condition={(state) => state.thread.isEmpty}>
          <p className="notice">Ask about the open document, or describe what you want to change.</p>
        </AuiIf>
        <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
      </ThreadPrimitive.Viewport>
      <ComposerPrimitive.Root className="composer">
        <ComposerPrimitive.Input placeholder="Message AgentCAD" rows={1} autoFocus />
        <AuiIf condition={(state) => !state.thread.isRunning}>
          <ComposerPrimitive.Send className="primary">Send</ComposerPrimitive.Send>
        </AuiIf>
        <AuiIf condition={(state) => state.thread.isRunning}>
          <ComposerPrimitive.Cancel>Stop</ComposerPrimitive.Cancel>
        </AuiIf>
      </ComposerPrimitive.Root>
    </ThreadPrimitive.Root>
  );
}

function UserMessage() {
  return (
    <MessagePrimitive.Root className="message user">
      <MessagePrimitive.Parts />
    </MessagePrimitive.Root>
  );
}

function AssistantMessage() {
  return (
    <MessagePrimitive.Root className="message assistant">
      <MessagePrimitive.Parts components={{ Text, Reasoning, Empty: Working, tools: { Fallback: ToolCall } }} />
    </MessagePrimitive.Root>
  );
}

function Text() {
  return <MarkdownTextPrimitive className="markdown" remarkPlugins={[remarkGfm]} smooth={false} />;
}

function Working() {
  const { thread } = useHost();
  if (thread?.pendingApprovals.length) return null;
  return <p className="working">Working…</p>;
}

function Reasoning({ text }: ReasoningMessagePartProps) {
  return (
    <details className="step">
      <summary>Thinking</summary>
      <pre>{text}</pre>
    </details>
  );
}

function ToolCall({ toolCallId, toolName, args, result, isError }: ToolCallMessagePartProps) {
  const { thread, images } = useHost();
  const needsApproval = thread?.pendingApprovals.includes(toolCallId) ?? false;
  const isRunning = result === undefined && (thread?.isRunning ?? false);
  const status = needsApproval ? "needs permission" : isRunning ? "running" : isError ? "failed" : result === undefined ? "stopped" : "done";
  const { purpose, code } = args as { purpose?: string; code?: string };

  return (
    <div className={`step tool ${needsApproval ? "asking" : ""}`}>
      <details open={needsApproval}>
        <summary>
          {TOOL_NAMES[toolName] ?? toolName}
          {purpose && `: ${purpose}`} <small data-status={status}>{status}</small>
        </summary>
        {code && <pre>{code}</pre>}
        {result !== undefined && <pre>{String(result)}</pre>}
      </details>
      {images[toolCallId] && <img src={images[toolCallId]} alt={String(result ?? "Screenshot")} />}
      {needsApproval && <Approval toolCallId={toolCallId} />}
    </div>
  );
}

function Approval({ toolCallId }: { toolCallId: string }) {
  const decide = (decision: ApprovalDecision) => () => send({ type: "approval", toolCallId, decision });
  return (
    <div className="approval">
      <p>This script can do anything your user account can. Run it?</p>
      <div className="row">
        <button type="button" className="primary" onClick={decide("once")}>
          Allow once
        </button>
        <button type="button" onClick={decide("session")}>
          Always in this chat
        </button>
        <button type="button" onClick={decide("deny")}>
          Deny
        </button>
      </div>
    </div>
  );
}
