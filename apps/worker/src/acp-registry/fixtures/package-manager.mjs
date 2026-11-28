import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const options = JSON.parse(readFileSync(join(root, "fixture.json"), "utf8"));
const args = process.argv.slice(2);

appendFileSync(
  join(root, "calls.jsonl"),
  JSON.stringify({
    args,
    cwd: process.cwd(),
    ambientCredentials: Boolean(process.env.NPM_TOKEN || process.env.UV_INDEX_PRIVATE_PASSWORD),
    usesUserConfig: process.env.NPM_CONFIG_USERCONFIG === options.ambientNpmrc,
    privateHome: process.env.HOME === process.env.USERPROFILE && process.env.HOME !== options.ambientHome,
  }) + "\n",
);

if (options.fail) {
  process.stderr.write("fixture-private-diagnostic");
  process.exit(1);
}

function executable(path) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "#!/bin/sh\nexit 0\n");
  chmodSync(path, 0o700);
}

if (args[0] === "install") {
  const prefix = args[args.indexOf("--prefix") + 1];
  const module = join(prefix, "node_modules", "@fixture", "copilot");
  mkdirSync(module, { recursive: true });
  writeFileSync(
    join(module, "package.json"),
    JSON.stringify({
      name: "@fixture/copilot",
      version: options.version,
      bin: { copilot: "./cli.js" },
    }),
  );
  executable(join(module, "cli.js"));
  executable(join(prefix, "node_modules", ".bin", process.platform === "win32" ? "copilot.cmd" : "copilot"));
} else if (args[0] === "venv") {
  mkdirSync(args.at(-1), { recursive: true });
} else if (args[0] === "pip" && args[1] === "install") {
  const bin = dirname(args[args.indexOf("--python") + 1]);
  executable(join(bin, process.platform === "win32" ? "fast-agent.exe" : "fast-agent"));
} else if (args[0] === "pip" && args[1] === "show") {
  process.stdout.write(`Name: fast-agent\nVersion: ${options.version}\n`);
} else process.exit(2);
