import { app } from "electron";
import { freemem, totalmem } from "node:os";
import type { Logs } from "./runtime/log.ts";
import { MEMORY_LOG_FLAG, startMemoryLog } from "./runtime/memory-log.ts";

export const memoryLogArgs = process.argv.includes(MEMORY_LOG_FLAG) ? [MEMORY_LOG_FLAG] : [];

export function startDesktopMemoryLog(logs: Logs) {
  if (!memoryLogArgs.length) return;

  const stop = startMemoryLog(() => {
    logs.write("desktop", `memory host os=${process.platform} total_bytes=${totalmem()} free_bytes=${freemem()}`);

    for (const { pid, creationTime, type, memory } of app.getAppMetrics()) {
      const { workingSetSize, privateBytes } = memory;
      const role = type.toLowerCase().replaceAll(" ", "-");
      const privateMemory = privateBytes === undefined ? "" : ` private_bytes=${privateBytes * 1024}`;

      logs.write(
        "desktop",
        `memory electron role=${role} pid=${pid} started_at_ms=${Math.trunc(creationTime)} working_set_bytes=${workingSetSize * 1024}${privateMemory}`,
      );
    }
  });

  app.once("quit", stop);
}
