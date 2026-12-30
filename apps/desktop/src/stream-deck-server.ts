import { isString } from "@canopy/domain/json";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { deckCommand, deckSessionFile, deckSnapshot, type DeckCommand, type DeckReply } from "@canopy/ui/stream-deck";

/** One authenticated line and one reply per connection. Never interpret a URL or accept arguments. */
function receive(socket: Socket, key: Buffer, run: (command: DeckCommand) => Promise<DeckReply>) {
  const expiry = setTimeout(() => socket.destroy(), 4000);
  socket.on("close", () => clearTimeout(expiry));
  socket.on("error", () => socket.destroy());
  let input = "";

  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    input += chunk;

    if (input.length > 96) {
      socket.destroy();

      return;
    }

    if (!input.includes("\n")) return;
    socket.pause();
    const [credential, name] = input.slice(0, -1).split(" ");
    const supplied = Buffer.from(credential ?? "");
    const parsed = deckCommand.safeParse(name);

    if (
      !parsed.success ||
      input !== `${credential} ${name}\n` ||
      supplied.length !== key.length ||
      !timingSafeEqual(supplied, key)
    ) {
      socket.destroy();

      return;
    }

    void run(parsed.data)
      .then((value) => {
        const reading = parsed.data === "snapshot" || parsed.data === "metrics";
        const result = reading ? (deckSnapshot.safeParse(value).data ?? null) : value === true;
        socket.end(JSON.stringify(result), () => socket.destroy());
      })
      .catch(() => socket.destroy());
  });
}

export async function startDeckServer(directory: string, run: (command: DeckCommand) => Promise<DeckReply>) {
  const path = join(directory, deckSessionFile);
  const key = Buffer.from(randomBytes(32).toString("hex"));
  const sockets = new Set<Socket>();

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    receive(socket, key, run);
  });

  server.maxConnections = 16;

  const close = () => {
    server.close();

    for (const socket of sockets) socket.destroy();
  };

  const temp = `${path}.${randomBytes(8).toString("hex")}.tmp`;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();

    if (!address || isString(address)) throw new Error("Missing local port");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(temp, JSON.stringify({ port: address.port, key: key.toString() }), { mode: 0o600, flag: "wx" });

    try {
      renameSync(temp, path);
    } catch (error) {
      unlinkSync(temp);
      throw error;
    }
  } catch (error) {
    close();
    throw error;
  }

  return () => {
    close();

    try {
      unlinkSync(path);
    } catch {
      // The port is already closed and the next start always replaces the key.
    }
  };
}
