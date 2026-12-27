// Runs the built agent as FreeCAD does: a clean environment and JSON lines.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startMockAnthropic } from "./mock-anthropic.mjs";

const runtime = join(import.meta.dirname, "../addon/AgentCAD/runtime");
const python = { tool: "run_python", input: { purpose: "Print", code: "print(1)" } };

let respond;
let api;
let dataDir;
let agent;
const records = [];
const waiters = new Set();

function send(record) {
  agent.stdin.write(`${JSON.stringify(record)}\n`);
}

/** Resolves with the first record after `from` that matches. */
function waitFor(match, from = records.length) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiters.delete(check);
      reject(new Error(`timeout; last records: ${JSON.stringify(records.slice(-3))}`));
    }, 15000);
    const check = () => {
      const found = records.slice(from).find(match);
      if (!found) return;
      clearTimeout(timer);
      waiters.delete(check);
      resolve(found);
    };
    waiters.add(check);
    check();
  });
}

const idle = (record) => record.type === "thread" && !record.isRunning && record.items.at(-1)?.role === "assistant";
const waitingForApproval = (record) => record.type === "thread" && record.pendingApprovals.length === 1;
const toolRequest = (tool) => (record) => record.type === "tool_request" && record.tool === tool;

/** The tool result the request ends with; Pi may add a system message after it. */
function lastToolResult({ messages }) {
  const { content } = messages.findLast((message) => message.role === "user");
  return Array.isArray(content) ? content.find((part) => part.type === "tool_result") : undefined;
}

/** Answers with one tool call, then with text once the result is in. */
function callThenText(call) {
  return (request) => (lastToolResult(request) ? [{ text: "Færdig" }] : [call]);
}

function startAgent() {
  agent = spawn(process.execPath, [join(runtime, "agent.mjs")], {
    env: { HOME: dataDir, AGENTCAD_DATA_DIR: dataDir, PI_CODING_AGENT_DIR: join(dataDir, "pi"), PI_OFFLINE: "1", PI_TELEMETRY: "0" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  let buffer = "";
  agent.stdout.setEncoding("utf8").on("data", (chunk) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop();
    records.push(...lines.map((line) => JSON.parse(line)));
    for (const check of [...waiters]) check();
  });
}

before(async () => {
  api = await startMockAnthropic((request, index) => respond(request, index));
  dataDir = mkdtempSync(join(tmpdir(), "agentcad-"));
  mkdirSync(join(dataDir, "pi"));
  writeFileSync(join(dataDir, "pi/models.json"), JSON.stringify({ providers: { anthropic: { baseUrl: api.url } } }));
  startAgent();
});

after(() => {
  agent.kill();
  api.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test("starts without keys and stores a key privately", async () => {
  send({ type: "ready" });
  const empty = await waitFor((record) => record.type === "config", 0);
  assert.deepEqual(empty.configured, []);
  assert.deepEqual(empty.models, []);

  const configured = waitFor((record) => record.type === "config" && record.configured.length === 1);
  send({ type: "set_key", provider: "anthropic", key: " sk-ant-test " });
  const config = await configured;
  assert.equal(config.current.provider, "anthropic");
  assert.ok(config.models.length > 5);
  assert.equal(statSync(join(dataDir, "pi/auth.json")).mode & 0o777, 0o600);
});

test("reads the document through FreeCAD, with only the FreeCAD tools available", async () => {
  respond = callThenText({ tool: "get_document" });
  const request = waitFor(toolRequest("get_document"));
  const done = waitFor(idle);
  send({ type: "prompt", text: "Hvad er åbent?" });
  send({ type: "tool_result", id: (await request).id, ok: true, text: "Document: Test\u2028linje" });
  const thread = await done;

  assert.deepEqual(thread.items.map((item) => item.role), ["user", "assistant"]);
  const [call, text] = thread.items[1].content;
  assert.equal(call.result, "Document: Test\u2028linje");
  assert.equal(call.isError, false);
  assert.equal(text.text, "Færdig");
  // Pi declares an inert placeholder of its own to Anthropic models.
  const tools = api.requests[0].body.tools.map((tool) => tool.name).filter((name) => !name.startsWith("__pi_"));
  assert.deepEqual(tools.sort(), ["get_document", "run_python", "take_screenshot"]);
  assert.equal(api.requests[0].headers["x-api-key"], "sk-ant-test");
});

test("a refused script never reaches FreeCAD", async () => {
  respond = callThenText(python);
  const from = records.length;
  const asked = waitFor(waitingForApproval);
  send({ type: "prompt", text: "Kør" });
  const done = waitFor((record) => idle(record) && record.items.length === 4);
  send({ type: "approval", toolCallId: (await asked).pendingApprovals[0], decision: "deny" });
  const thread = await done;
  assert.equal(thread.items.at(-1).content[0].isError, true);
  assert.equal(records.slice(from).some(toolRequest("run_python")), false);
});

test("allowing once asks again, allowing the session does not", async () => {
  respond = callThenText(python);
  for (const decision of ["once", "session"]) {
    const asked = waitFor(waitingForApproval);
    const request = waitFor(toolRequest("run_python"));
    send({ type: "prompt", text: "Kør" });
    send({ type: "approval", toolCallId: (await asked).pendingApprovals[0], decision });
    const { id } = await request;
    const done = waitFor(idle);
    send({ type: "tool_result", id, ok: true, text: "1" });
    await done;
  }
  const from = records.length;
  const request = waitFor(toolRequest("run_python"));
  send({ type: "prompt", text: "Kør" });
  const { id } = await request;
  const done = waitFor(idle);
  send({ type: "tool_result", id, ok: true, text: "1" });
  await done;
  assert.equal(records.slice(from).some(waitingForApproval), false);
});

test("a new conversation is empty and asks for permission again; stopping refuses the script", async () => {
  const cleared = waitFor((record) => record.type === "thread" && record.items.length === 0);
  send({ type: "new_session" });
  await cleared;

  respond = callThenText(python);
  const from = records.length;
  const asked = waitFor(waitingForApproval);
  send({ type: "prompt", text: "Kør" });
  await asked;
  const stopped = waitFor((record) => record.type === "thread" && !record.isRunning && record.pendingApprovals.length === 0);
  send({ type: "abort" });
  await stopped;
  assert.equal(records.slice(from).some(toolRequest("run_python")), false);
});

test("a tool error from FreeCAD reaches the model", async () => {
  respond = callThenText({ tool: "get_document" });
  const request = waitFor(toolRequest("get_document"));
  const done = waitFor(idle);
  send({ type: "prompt", text: "Læs" });
  send({ type: "tool_result", id: (await request).id, ok: false, error: "No document is open" });
  await done;
  const result = lastToolResult(api.requests.at(-1).body);
  assert.equal(result.is_error, true);
  assert.match(JSON.stringify(result.content), /No document is open/);
});

test("a screenshot reaches the model and the UI, without asking", async () => {
  respond = callThenText({ tool: "take_screenshot", input: { view: "iso" } });
  const from = records.length;
  const request = waitFor(toolRequest("take_screenshot"));
  const shown = waitFor((record) => record.type === "image");
  const done = waitFor(idle);
  send({ type: "prompt", text: "Se" });
  const { id, args } = await request;
  assert.deepEqual(args, { view: "iso" });
  send({ type: "tool_result", id, ok: true, text: "Screenshot", image: "iVBORw0KGgo=" });
  assert.equal((await shown).src, "data:image/png;base64,iVBORw0KGgo=");
  await done;
  const { content } = lastToolResult(api.requests.at(-1).body);
  assert.equal(content.find((part) => part.type === "image").source.data, "iVBORw0KGgo=");
  assert.equal(records.slice(from).filter((record) => record.type === "image").length, 1);
  assert.equal(records.slice(from).some(waitingForApproval), false);
});

test("stopping drops a tool request that FreeCAD has not started", async () => {
  respond = callThenText({ tool: "get_document" });
  const request = waitFor(toolRequest("get_document"));
  send({ type: "prompt", text: "Vent" });
  const { id } = await request;
  const cancelled = waitFor((record) => record.type === "tool_cancel");
  const stopped = waitFor((record) => record.type === "thread" && !record.isRunning);
  send({ type: "abort" });
  assert.equal((await cancelled).id, id);
  await stopped;
});

const docA = { uid: "uid-a", name: "A", label: "Part A" };
const docB = { uid: "uid-b", name: "B", label: "Part B" };

/** Activates a document and resolves with the thread and chat list the UI gets for it. */
async function activate(document) {
  const thread = waitFor((record) => record.type === "thread");
  const chats = waitFor((record) => record.type === "chats" && record.document === (document?.label ?? null));
  send({ type: "document", document });
  return { chats: await chats, thread: await thread };
}

async function say(text) {
  respond = () => [{ text: `Svar på ${text}` }];
  const done = waitFor((record) => idle(record) && record.items.at(-1).content.at(-1)?.text === `Svar på ${text}`);
  const listed = waitFor((record) => record.type === "chats" && record.chats.some((chat) => chat.title === text));
  send({ type: "prompt", text });
  await done;
  return listed;
}

const firstText = (thread) => thread.items[0]?.content[0].text;

test("each document has its own chats, which can be reopened", async () => {
  assert.equal((await activate(docA)).thread.items.length, 0);
  await say("A1");
  assert.equal((await activate(docB)).thread.items.length, 0);
  await say("B1");

  const back = await activate(docA);
  assert.equal(firstText(back.thread), "A1");
  assert.deepEqual(back.chats.chats.filter((chat) => chat.linked).map((chat) => chat.title), ["A1"]);

  const cleared = waitFor((record) => record.type === "thread" && record.items.length === 0);
  send({ type: "new_session" });
  await cleared;
  const listed = await say("A2");
  assert.deepEqual(listed.chats.filter((chat) => chat.linked).map((chat) => chat.title), ["A2", "A1"]);

  const reopened = waitFor((record) => record.type === "thread" && firstText(record) === "A1");
  send({ type: "open_chat", id: listed.chats.find((chat) => chat.title === "A1").id });
  await reopened;
});

test("a running chat keeps its document until it is done", async () => {
  respond = callThenText({ tool: "get_document" });
  const request = waitFor(toolRequest("get_document"));
  send({ type: "prompt", text: "Læs" });
  const { id, document } = await request;
  assert.equal(document, "A");
  const from = records.length;
  send({ type: "document", document: docB });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(records.slice(from).some((record) => record.type === "chats"), false);
  const switched = waitFor((record) => record.type === "thread" && firstText(record) === "B1");
  send({ type: "tool_result", id, ok: true, text: "ok" });
  await switched;
});

test("a document opened by a chat without one takes over that chat", async () => {
  await activate(null);
  respond = callThenText({ tool: "get_document" });
  const request = waitFor(toolRequest("get_document"));
  send({ type: "prompt", text: "Lav et nyt dokument" });
  const { id } = await request;
  const docC = { uid: "uid-c", name: "C", label: "Part C" };
  send({ type: "document", document: docC });
  const listed = waitFor((record) => record.type === "chats" && record.document === "Part C");
  send({ type: "tool_result", id, ok: true, text: "ok" });
  const { chats, current } = await listed;
  assert.deepEqual(chats.find((chat) => chat.id === current)?.linked, true);
});

test("the chosen model and the document's chat survive a restart", async () => {
  await activate(docB);
  const chosen = waitFor((record) => record.type === "config" && record.current.id === "claude-opus-5-6");
  send({ type: "set_model", provider: "anthropic", id: "claude-opus-5-6" });
  await chosen;
  const exited = new Promise((resolve) => agent.once("exit", resolve));
  agent.stdin.end();
  assert.equal(await exited, 0);

  startAgent();
  const config = waitFor((record) => record.type === "config");
  const { thread } = await activate(docB);
  assert.equal((await config).current.id, "claude-opus-5-6");
  assert.equal(firstText(thread), "B1");
});
