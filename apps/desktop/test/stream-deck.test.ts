import { expect, test } from "bun:test";
import { readFileSync, existsSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { parseJson } from "@canopy/domain/json";
import { deckSession, deckSessionFile } from "@canopy/ui/stream-deck";
import { startDeckServer } from "../src/stream-deck-server.ts";

function exchange(port: number, request: string) {
  return new Promise<string>((resolve, reject) => {
    const client = createConnection(port, "127.0.0.1");
    let reply = "";
    client.setEncoding("utf8");
    client.once("connect", () => client.write(request + "\n"));
    client.on("data", (chunk: string) => {
      reply += chunk;
    });
    client.once("error", reject);
    client.once("close", () => resolve(reply));
  });
}

test("Stream Deck accepts only the current session and known commands, and exposes only aggregates", async () => {
  const directory = tempDir("canopy-deck-");
  const file = join(directory, deckSessionFile);
  const session = () => deckSession.parse(parseJson(readFileSync(file, "utf8")));
  const calls: string[] = [];

  const snapshot = {
    activity: { working: 2, approval: 1, answer: 0, completed: 3, failed: 0 },
    workers: 4,
    online: 3,
    limits: { claude: 22, codex: 50, grok: null, antigravity: null },
    tokens: null,
    cost: null,
  };

  const disconnect = await startDeckServer(directory, async () => false);
  const previous = session();
  disconnect();
  expect(existsSync(file)).toBe(false);

  const close = await startDeckServer(directory, async (command) => {
    calls.push(command);

    return command === "snapshot" ? { ...snapshot, title: "Private thread" } : true;
  });

  try {
    const { port, key } = session();
    expect(await exchange(port, `${previous.key} new`)).toBe("");
    expect(await exchange(port, `${key} /settings`)).toBe("");
    expect(await exchange(port, `${key} new extra`)).toBe("");
    expect(calls).toEqual([]);
    expect(await exchange(port, `${key} new`)).toBe("true");
    expect(parseJson(await exchange(port, `${key} snapshot`))).toEqual(snapshot);
    expect(calls).toEqual(["new", "snapshot"]);
  } finally {
    close();
  }
});
