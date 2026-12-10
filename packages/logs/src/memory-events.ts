import type { LogSource } from "./limits.ts";

const os = "darwin|linux|win32";
const roles = "browser|tab|gpu|utility|zygote|sandbox-helper|pepper-plugin|pepper-plugin-broker|unknown";
const integer = "0|[1-9]\\d{0,14}";
const number = `(${integer})`;
const host = new RegExp(`^memory host os=(${os}) total_bytes=${number} free_bytes=${number}$`);

const electron = new RegExp(
  `^memory electron role=(${roles}) pid=${number} started_at_ms=${number} working_set_bytes=${number}(?: private_bytes=${number})?$`,
);

const controller = new RegExp(
  `^memory controller pid=${number} started_at_ms=${number} rss_bytes=${number} heap_used_bytes=${number} heap_total_bytes=${number} external_bytes=${number}$`,
);

export function memoryEvent(message: string, source: LogSource) {
  if (source === "desktop") {
    const system = host.exec(message);

    if (system) {
      const [, platform, total, free] = system;

      return { event: "memory_host", os: platform, totalBytes: Number(total), freeBytes: Number(free) };
    }

    const child = electron.exec(message);

    if (child) {
      const [, role, pid, startedAt, workingSet, privateMemory] = child;

      return {
        event: "memory_electron",
        role,
        pid: Number(pid),
        startedAtMs: Number(startedAt),
        workingSetBytes: Number(workingSet),
        privateBytes: privateMemory === undefined ? undefined : Number(privateMemory),
      };
    }
  }

  const runtime = source === "web" ? controller.exec(message) : undefined;

  if (runtime) {
    const [, pid, startedAt, rss, heapUsed, heapTotal, external] = runtime;

    return {
      event: "memory_controller",
      pid: Number(pid),
      startedAtMs: Number(startedAt),
      rssBytes: Number(rss),
      heapUsedBytes: Number(heapUsed),
      heapTotalBytes: Number(heapTotal),
      externalBytes: Number(external),
    };
  }

  return undefined;
}

const prefix = '^\\{"at":\\d{1,16},"source":';
const legacy = '"legacy":(?:true|false)';

const hostRecord = new RegExp(
  `${prefix}"desktop","event":"memory_host",${legacy},"os":"(?:${os})","totalBytes":${number},"freeBytes":${number}\\}\\n$`,
);

const electronRecord = new RegExp(
  `${prefix}"desktop","event":"memory_electron",${legacy},"role":"(?:${roles})","pid":${number},"startedAtMs":${number},"workingSetBytes":${number}(?:,"privateBytes":${number})?\\}\\n$`,
);

const controllerRecord = new RegExp(
  `${prefix}"web","event":"memory_controller",${legacy},"pid":${number},"startedAtMs":${number},"rssBytes":${number},"heapUsedBytes":${number},"heapTotalBytes":${number},"externalBytes":${number}\\}\\n$`,
);

export function verifiedMemoryRecord(line: string, source: LogSource) {
  if (source === "desktop") return hostRecord.test(line) || electronRecord.test(line);

  return source === "web" && controllerRecord.test(line);
}
