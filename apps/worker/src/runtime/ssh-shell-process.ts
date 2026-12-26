import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { sshDestination } from "../providers/ssh-shell-tool.ts";
import { posixShell } from "./thread-shell-protocol.ts";
import { startShellProcess } from "./thread-shell-process.ts";

export function systemSsh() {
  if (process.platform !== "win32") return ["/usr/bin/ssh", "/bin/ssh"].find((file) => existsSync(file));

  const root = process.env["SystemRoot"] || process.env["SYSTEMROOT"];

  if (!root || !isAbsolute(root)) return;
  const ssh = join(root, "System32", "OpenSSH", "ssh.exe");

  return existsSync(ssh) ? ssh : undefined;
}

type Destination = NonNullable<ReturnType<typeof sshDestination>>;

// Only pass device settings needed by OpenSSH. Never load a provider environment, workspace executable or SSH config.
// Even reading the latter with ssh -G could run Match exec before the user approves an operation.
function sshEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { LANG: "C" };

  for (const key of ["HOME", "USERPROFILE", "SystemRoot", "SYSTEMROOT", "SSH_AUTH_SOCK", "TEMP", "TMP"]) {
    const value = process.env[key];

    if (value && isAbsolute(value)) env[key] = value;
  }

  return env;
}

export function startSshShell(executable: string, dataDir: string, destination: Destination) {
  return startShellProcess({
    shell: "/bin/sh",
    cwd: dataDir,
    env: sshEnvironment(),
    separateStderr: false,
    transport: true,
    protocol: posixShell("/bin/sh"),
    command: [
      executable,
      "-F",
      "none",
      "-T",
      "-a",
      "-x",
      "-S",
      "none",
      "-oBatchMode=yes",
      "-oPreferredAuthentications=publickey",
      "-oStrictHostKeyChecking=yes",
      "-oUpdateHostKeys=no",
      "-oClearAllForwardings=yes",
      "-oPermitLocalCommand=no",
      "-oEscapeChar=none",
      "-oConnectTimeout=12",
      "-oServerAliveInterval=20",
      "-oServerAliveCountMax=2",
      "-l",
      destination.user,
      "-p",
      String(destination.port),
      "--",
      destination.host,
      "exec /bin/sh -s",
    ],
  });
}
