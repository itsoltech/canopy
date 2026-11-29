import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { piAdapter, piEngine } from "./curated.ts";

export const piLauncher = "canopy-pi-acp";

/** Let npm generate its normal platform launchers, including its argument-forwarding .cmd shim on Windows. */
export async function preparePiLauncher(scratch: string) {
  const dir = join(scratch, piLauncher);
  await mkdir(dir, { mode: 0o700 });
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({
      name: piLauncher,
      version: "1.0.0",
      private: true,
      bin: { [piLauncher]: "run.mjs" },
    }),
    { flag: "wx", mode: 0o600 },
  );
  // --install-links packs this local package alongside the two publisher packages. Each versioned installation
  // locates its own engine after publication, including when a saved profile activates a newer installation.
  await writeFile(
    join(dir, "run.mjs"),
    `#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const modules = fileURLToPath(new URL("../", import.meta.url));
const adapter = join(modules, ${JSON.stringify(piAdapter)});
const { bin } = JSON.parse(readFileSync(join(adapter, "package.json"), "utf8"));
const entry = join(adapter, typeof bin === "string" ? bin : bin["openma-pi-acp"]);
if (process.argv.slice(2).some(arg => arg === "--pi-package-dir" || arg.startsWith("--pi-package-dir="))) {
  process.stderr.write("Canopy manages the Pi engine for this installation. Remove --pi-package-dir.\\n");
  process.exit(2);
}
process.argv[1] = entry;
process.argv.push("--pi-package-dir", join(modules, ${JSON.stringify(piEngine)}));
await import(pathToFileURL(entry).href);
`,
    { flag: "wx", mode: 0o700 },
  );

  return dir;
}
