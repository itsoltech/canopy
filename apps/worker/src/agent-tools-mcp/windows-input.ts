import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { InputChannel } from "./elevated-input.ts";
import { abortable } from "./protocol.ts";

const identity = z.tuple([
  z.coerce.number().int().positive().max(0xffffffff),
  z.string().regex(/^[1-9]\d{0,19}$/),
  z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^\p{Cc}\p{Cf}\\/]+$/u),
]);

/** The stdio child is unelevated. Only its signed, narrow Windows input peer requests UAC. */
function openChannel(path: string, hwnd: string): InputChannel {
  const child = Bun.spawn([path, "inspect", hwnd], {
    cwd: dirname(path),
    env: { SystemRoot: process.env["SystemRoot"], TEMP: process.env["TEMP"], TMP: process.env["TMP"] },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });

  const reader = child.stdout.getReader();

  async function response(signal: AbortSignal) {
    const chunks: Uint8Array[] = [];
    let size = 0;

    for (;;) {
      const part = await abortable(reader.read(), signal);

      if (part.done) throw new Error("Windows input unavailable");
      size += part.value.length;

      if (size > 2048) throw new Error("Invalid input response");
      chunks.push(part.value);

      if (part.value.at(-1) === 10) return Buffer.concat(chunks).toString("utf8").slice(0, -1);
    }
  }

  return {
    closed: child.exited.then(() => {}),
    async identify(signal) {
      const [pid, created, app] = identity.parse((await response(signal)).split("\t"));

      return { pid, created, app };
    },
    async exchange(line, signal) {
      signal.throwIfAborted();
      await child.stdin.write(line + "\n");
      await child.stdin.flush();

      return response(signal);
    },
    close() {
      if (child.exitCode === null && !child.killed) child.kill();
    },
  };
}

export function windowsInput() {
  if (process.platform !== "win32" || !process.env["CANOPY_DESKTOP_DATA_DIR"]) return undefined;
  const path = join(dirname(process.execPath), "CanopyDesktopInput.exe");

  return existsSync(path) ? (hwnd: string) => openChannel(path, hwnd) : undefined;
}
