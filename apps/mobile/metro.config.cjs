const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

// Expo start, native release bundles and EAS Update all enter through Metro.
const root = resolve(__dirname, "../..");

execFileSync(
  "bun",
  [
    resolve(root, "apps/web/scripts/mobile-markdown.ts"),
    resolve(__dirname, "src/features/workspace/markdown-preview.generated.json"),
    resolve(__dirname, "src/features/licenses/notices.generated.json"),
    resolve(__dirname, "src/features/models3d/model.generated.json"),
  ],
  { cwd: root, stdio: "inherit", env: { ...process.env, NODE_ENV: "production" } },
);

// Each offline renderer runs only static first-party code under its own CSP hash.
function bundleOffline(source, output) {
  const js = execFileSync("bun", ["build", source, "--target=browser", "--format=iife", "--minify"], {
    cwd: root,
    encoding: "utf8",
  }).trim();

  if (/<\/script|<!--/i.test(js)) throw new Error(`Unexpected HTML delimiter in ${source}.`);

  writeFileSync(output, JSON.stringify({ js, hash: createHash("sha256").update(js).digest("base64") }));
}

const plot = resolve(__dirname, "src/features/attachments/audio-plot");

bundleOffline(`${plot}.ts`, `${plot}.generated.json`);

bundleOffline(
  resolve(root, "apps/web/src/lib/features/preview/mobile-report.ts"),
  resolve(__dirname, "src/features/preview/report.generated.json"),
);

// Expo configures Bun workspaces and TS package exports, including contracts, automatically.
module.exports = getDefaultConfig(__dirname);
