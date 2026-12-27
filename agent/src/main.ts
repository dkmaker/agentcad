import { StringDecoder } from "node:string_decoder";
import { AgentHost } from "./host.ts";
import type { AgentInput, AgentOutput } from "./protocol.ts";

const dataDir = process.env.AGENTCAD_DATA_DIR;
if (!dataDir) throw new Error("AGENTCAD_DATA_DIR is not set");

// stdout carries protocol records only.
const writeStdout = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;

function send(record: AgentOutput): void {
  writeStdout(`${JSON.stringify(record)}\n`);
}

function reportError(error: unknown): void {
  console.error(error);
  send({ to: "ui", type: "error", message: error instanceof Error ? error.message : String(error) });
}

process.on("unhandledRejection", reportError);

const host = await AgentHost.create(dataDir, send);

// Split on LF only: readline also splits on U+2028, which is valid inside JSON strings.
const decoder = new StringDecoder("utf8");
let buffer = "";
process.stdin.on("data", (chunk: Buffer) => {
  buffer += decoder.write(chunk);
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (line) host.handle(JSON.parse(line) as AgentInput).catch(reportError);
  }
});

process.stdin.on("end", () => {
  host.dispose().finally(() => process.exit(0));
});
