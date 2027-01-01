import { test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { joinPoolTailnet } from "./pool-network-relay.ts";

test.skipIf(process.platform !== "linux")(
  "the pool CLI can reopen the key on stdin without exposing it through argv or env",
  async () => {
    const key = "tskey-auth-" + randomUUID();
    const digest = createHash("sha256").update(key).digest("hex");

    // A normal Bun subprocess pipe can be read on fd 0 but cannot be reopened by path.
    const cli = `
    import { createHash } from "node:crypto";
    import { readFileSync, readlinkSync } from "node:fs";
    const flag = process.argv.find(arg => arg.startsWith("--auth-key=file:"));
    const path = flag?.slice("--auth-key=file:".length);
    if (path !== "/dev/stdin") process.exit(1);
    const key = readFileSync(path, "utf8").trim();
    if (createHash("sha256").update(key).digest("hex") !== "${digest}") process.exit(2);
    if (JSON.stringify([process.argv, process.env]).includes(key)) process.exit(3);
    const source = readlinkSync("/proc/self/fd/0");
    if (!source.startsWith("/memfd:") && !source.startsWith("pipe:")) process.exit(4);
  `;

    await joinPoolTailnet({ directory: "/", command: [process.execPath, "-e", cli] }, key);
  },
);
