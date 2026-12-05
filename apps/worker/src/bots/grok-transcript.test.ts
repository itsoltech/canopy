import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Provider, RunBotTurnSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { runGrokBot } from "./grok.ts";
import { botSession } from "./session.ts";
import { grokTranscriptPath, readGrokTurn } from "../providers/grok/transcript.ts";
import type { TurnHarness } from "../journal/index.ts";
import { TurnOutcome } from "@canopy/contracts";

const temp = tempDirs();

test.skipIf(!Bun.which("grok"))(
  "Grok persists resumed turns with separate offsets and rebuilds after losing its transcript",
  async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        request.method === "GET"
          ? Response.json({ data: [{ id: "fixture-grok" }] })
          : new Response(
              `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 0, model: "fixture-grok", choices: [{ index: 0, delta: { role: "assistant", content: "TRANSCRIPT_OK" }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 0, model: "fixture-grok", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\ndata: [DONE]\n\n`,
              { headers: { "content-type": "text/event-stream" } },
            ),
    });

    const input = create(RunBotTurnSchema, {
      botId: crypto.randomUUID(),
      turnId: crypto.randomUUID(),
      provider: Provider.GROK,
      profileId: "fixture",
      model: "fixture-grok",
      historyJson: "[]",
      input: "Say TRANSCRIPT_OK",
      instructions: "You are a conversational assistant.",
    });

    let harness: TurnHarness | undefined;
    let previousSession = "";

    // Linux Grok can already write to /tmp, which masks a missing grant for durable sessions.
    const root =
      process.platform === "linux"
        ? mkdtempSync(join(homedir(), ".canopy-grok-transcript-"))
        : temp("canopy-grok-transcript-");

    try {
      for (let turn = 0; turn < 3; turn += 1) {
        input.turnId = crypto.randomUUID();
        const session = botSession(input, { dataDir: root, sourceHome: root, linkLogin: false });
        const usage: bigint[] = [];
        const decisions: string[] = [];
        await runGrokBot({
          input,
          session,
          executable: "grok",
          signal: AbortSignal.timeout(20_000),
          clientVersion: "test",
          profile: {
            kind: "cliproxyapi",
            id: "fixture",
            providers: ["grok"],
            baseUrl: server.url,
            apiKey: "fixture",
            env: {},
            runtime: {},
          },
          mcp: { url: "", headers: {} },
          record: async (event) => {
            if (event.body?.case === "notice" && event.body.value.code === "bot_session" && event.body.value.dataJson)
              decisions.push(event.body.value.dataJson);

            if (event.body?.case === "usageUpdated" && event.body.value.usage?.scope === 1)
              usage.push(event.body.value.usage.inputTokens ?? 0n);
          },
          content: async () => ({ text: input.input, images: [], documents: [] }),
          noteHarness: async (value) => {
            harness = value;
          },
        });

        expect(usage).toEqual([1n]);

        if (!harness) throw new Error("Harness record missing");

        if (turn === 1) {
          expect(harness.sessionId).toBe(previousSession);
          expect(harness.offset).toBeGreaterThan(0);
        }

        if (turn === 2) {
          expect(harness.sessionId).not.toBe(previousSession);
          expect(harness.offset).toBe(0);
          expect(decisions.map((value) => JSON.parse(value))).toEqual([
            { provider: "grok", mode: "rebuilt", reason: "transcript_missing" },
          ]);
        }

        previousSession = harness.sessionId;
        const record = await readGrokTurn(harness.transcript, harness.sessionId, harness.offset, input.turnId);
        expect(record?.end?.outcome).toBe(TurnOutcome.COMPLETED);
        expect(
          record?.items
            .filter((i) => i.content?.case === "agentMessage")
            .map((i) => (i.content?.case === "agentMessage" ? i.content.value.text : "")),
        ).toEqual(["TRANSCRIPT_OK"]);

        if (turn === 1) {
          const path = grokTranscriptPath(harness.transcript, previousSession, "chat_history.jsonl");
          expect(path).toBeDefined();
          rmSync(dirname(path!), { recursive: true });
        }
      }
    } finally {
      await server.stop(true);
      rmSync(root, { recursive: true, force: true });
    }
  },
  45_000,
);
