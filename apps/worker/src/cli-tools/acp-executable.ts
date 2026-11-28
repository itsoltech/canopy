import { accessSync, constants, statSync } from "node:fs";
import { devNull } from "node:os";
import { delimiter, extname, isAbsolute, join, parse } from "node:path";

function absolute(path: string): boolean {
  // A path rooted on Windows' current drive still depends on the process's working directory.
  return isAbsolute(path) && (process.platform !== "win32" || parse(path).root.length > 1);
}

function directories(path: string | undefined): string[] {
  return (path ?? "").split(delimiter).filter(absolute);
}

/** A child may start an interpreter via its shebang. An empty POSIX PATH would search its working directory. */
export function safeAcpPath(path: string | undefined): string {
  return directories(path).join(delimiter) || devNull;
}

export function validAcpExecutable(command: string): boolean {
  return Boolean(
    command.trim() &&
    !/[\0\r\n]/.test(command) &&
    (absolute(command) || (!/[\\/:]/.test(command) && command !== "." && command !== "..")),
  );
}

/** Resolve the owner's command once on the worker, before a thread selects its working directory. */
export function resolveAcpExecutable(command: string, path: string | undefined) {
  if (!validAcpExecutable(command)) return;

  const candidates = absolute(command) ? [command] : directories(path).map((dir) => join(dir, command));

  const windows = process.platform === "win32";
  const suffixes = windows && !extname(command) ? [".exe", ".com", ".cmd", ".bat"] : [""];

  for (const candidate of candidates) {
    for (const suffix of suffixes) {
      const executable = candidate + suffix;

      if (windows && !/\.(?:exe|com|cmd|bat)$/i.test(executable)) continue;

      try {
        const file = statSync(executable, { bigint: true });

        if (!file.isFile()) continue;
        accessSync(executable, constants.X_OK);

        // Keep the selected path: multicall launchers can use their symlink name. Re-stat it on config refresh.
        return { executable, revision: [file.dev, file.ino, file.size, file.ctimeNs, file.mtimeNs].join("/") };
      } catch {
        // A missing, inaccessible or broken executable in an earlier PATH entry does not hide the next one.
      }
    }
  }

  return undefined;
}
