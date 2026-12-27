// A local stand-in for the Anthropic Messages API that answers from a script.
import { createServer } from "node:http";

/** @param {(request: any, index: number) => Array<{text?: string, tool?: string, input?: object}>} respond */
export async function startMockAnthropic(respond) {
  const requests = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const request = JSON.parse(body);
      requests.push({ headers: req.headers, body: request });
      const blocks = respond(request, requests.length - 1);
      res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      event("message_start", {
        message: {
          id: `msg_${requests.length}`,
          type: "message",
          role: "assistant",
          model: request.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 1 },
        },
      });
      blocks.forEach((block, index) => {
        if (block.text !== undefined) {
          event("content_block_start", { index, content_block: { type: "text", text: "" } });
          for (const piece of block.text.match(/.{1,8}/gsu) ?? [])
            event("content_block_delta", { index, delta: { type: "text_delta", text: piece } });
        } else {
          const id = `toolu_${requests.length}_${index}`;
          event("content_block_start", { index, content_block: { type: "tool_use", id, name: block.tool, input: {} } });
          event("content_block_delta", {
            index,
            delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input ?? {}) },
          });
        }
        event("content_block_stop", { index });
      });
      const stop = blocks.some((block) => block.tool) ? "tool_use" : "end_turn";
      event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } });
      event("message_stop", {});
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { requests, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
