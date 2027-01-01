import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseJson } from "@canopy/domain/json";
import { deckSession, deckSessionFile, deckSnapshot, type DeckCommand, type DeckReply } from "@canopy/ui/stream-deck";

const profile =
  process.platform === "win32" ? process.env["APPDATA"] : join(homedir(), "Library", "Application Support");

export async function request(command: DeckCommand): Promise<DeckReply> {
  if (!profile) return null;

  try {
    const file = await readFile(join(profile, "Canopy", deckSessionFile), "utf8");
    const { port, key } = deckSession.parse(parseJson(file));

    return await new Promise<DeckReply>((resolve) => {
      const socket = createConnection(port, "127.0.0.1");
      const timeout = setTimeout(() => socket.destroy(), 3500);
      let body = "";
      socket.setEncoding("utf8");
      socket.on("error", () => socket.destroy());
      socket.once("connect", () => socket.write(`${key} ${command}\n`));
      socket.on("data", (chunk: string) => {
        body += chunk;

        if (body.length > 4096) socket.destroy();
      });
      socket.once("end", () => {
        const value = parseJson(body);
        resolve(
          command === "snapshot" || command === "metrics"
            ? (deckSnapshot.safeParse(value).data ?? null)
            : value === true,
        );
      });
      socket.once("close", () => {
        clearTimeout(timeout);
        resolve(null);
      });
    });
  } catch {
    // Desktop is closed, starting or the owner hasn't enabled Stream Deck.
    return null;
  }
}
