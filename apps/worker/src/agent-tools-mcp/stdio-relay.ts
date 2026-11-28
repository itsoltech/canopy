import { request, type IncomingMessage } from "node:http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { JSONRPCResponseSchema, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { MAX_PENDING } from "./protocol.ts";

const FRAME_BYTES = 16 * 1024 * 1024;

async function forward(url: URL, authorization: string, message: JSONRPCMessage, signal: AbortSignal) {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        agent: false,
        signal,
        headers: { Authorization: authorization, "Content-Type": "application/json", Accept: "application/json" },
      },
      resolve,
    );

    req.once("error", reject);
    req.end(JSON.stringify(message));
  });

  try {
    if (!("id" in message)) return;

    if (response.statusCode !== 200) throw new Error("Canopy MCP request failed");
    const chunks: Uint8Array[] = [];
    let size = 0;

    for await (const chunk of response) {
      size += chunk.length;

      if (size > FRAME_BYTES) throw new Error("Canopy MCP reply exceeded its size limit");
      chunks.push(chunk);
    }

    const reply = JSONRPCResponseSchema.parse(JSON.parse(Buffer.concat(chunks, size).toString("utf8")));

    if (reply.id !== message.id) throw new Error("Canopy MCP reply has an unexpected ID");

    return reply;
  } finally {
    response.destroy();
  }
}

/** Expose a worker-owned, authenticated loopback endpoint to one stdio-only ACP agent. */
export async function runAcpMcpRelay(): Promise<number> {
  const url = URL.parse(process.env["CANOPY_ACP_MCP_URL"] ?? "");
  const authorization = process.env["CANOPY_ACP_MCP_AUTH"];

  if (
    !url ||
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.username ||
    url.password ||
    !authorization?.startsWith("Bearer ")
  )
    return 1;

  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: FRAME_BYTES });
  const stopped = new AbortController();
  const done = Promise.withResolvers<void>();

  const close = () => {
    stopped.abort();
    done.resolve();
  };

  let pending = 0;
  transport.onclose = close;
  transport.onerror = close;
  transport.onmessage = (message) => {
    if (stopped.signal.aborted || !("method" in message)) return;

    if (pending >= MAX_PENDING * 2) {
      close();

      return;
    }

    pending++;
    void forward(url, authorization, message, stopped.signal)
      .then(async (reply) => {
        if (reply && !stopped.signal.aborted) await transport.send(reply);
      })
      .catch(async () => {
        if ("id" in message && !stopped.signal.aborted)
          await transport.send({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32603, message: "Canopy MCP request failed" },
          });
      })
      .catch(close)
      .finally(() => {
        pending--;
      });
  };

  process.stdin.once("end", close);
  process.stdin.once("close", close);
  process.stdout.once("error", close);

  try {
    await transport.start();
    await done.promise;

    return 0;
  } finally {
    await transport.close();
    process.stdin.off("end", close);
    process.stdin.off("close", close);
    process.stdout.off("error", close);
  }
}
