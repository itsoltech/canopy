import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });

const NATIVE_EXACT_PATHS = new Set([
  "scripts/build-binaries.ts",
  "scripts/macos-sqlite.ts",
  "scripts/prepare-sqlite-reads.ts",
  "scripts/version.ts",
  "scripts/release-licenses.ts",
  "bun.lock",
  "package.json",
  "mise.toml",
  "apps/web/static/channels/development/icon.icns",
  // Integration tests explicitly executed in .github/workflows/native-checks.yml.
  "tests/integration/tailscale-desktop-detection.test.ts",
  "tests/integration/connector-oauth-egress.test.ts",
  "tests/integration/device-skill-inventory.test.ts",
  "tests/integration/device-artifacts.test.ts",
  "tests/integration/device-artifact-ipa.test.ts",
  "tests/integration/remote-device-ios.live.test.ts",
  "tests/integration/thread-directory-race.test.ts",
  "tests/integration/codex-bot-profile-login.test.ts",
  "tests/integration/codex-browser-login.live.test.ts",
  "tests/integration/worktree-creation-failure.test.ts",
]);

const NATIVE_PREFIXES = [
  "apps/desktop/",
  "apps/worker/",
  "packages/process-governor/",
  "packages/db/src/sqlite",
  "packages/db/test/sqlite-",
  "packages/db/src/index",
  "apps/gateway/src/sqlite-",
  ".github/",
];

const CODEX_MATRIX_EXACT_PATHS = new Set([".github/workflows/native-checks.yml", "bun.lock", "package.json"]);

const CODEX_MATRIX_PREFIXES = [
  "apps/worker/src/providers/codex/",
  "apps/worker/src/bots/codex-",
  "apps/worker/src/runtime/project-secret-",
  "apps/worker/src/config/user-configuration",
];

function isNativePath(path: string) {
  return NATIVE_EXACT_PATHS.has(path) || NATIVE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function isCodexMatrixPath(path: string) {
  return CODEX_MATRIX_EXACT_PATHS.has(path) || CODEX_MATRIX_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function isSafeClientDeletion(path: string) {
  return (
    webSource(path) ||
    /^apps\/web\/test\/.+\.test\.ts$/.test(path) ||
    path.startsWith("apps/mobile/") ||
    (/^apps\/desktop\/test\/.+\.test\.ts$/.test(path) && path !== "apps/desktop/test/packaging.test.ts")
  );
}

export function changedFiles(base: string, head?: string) {
  const ancestor = git("merge-base", "--", base, head ?? "HEAD").trim();
  // Keep both sides of moves. A deleted module is invisible to the current import graph.
  const diff = git("diff", "--no-renames", "--name-status", "-z", ancestor, ...(head ? [head] : []), "--");
  const fields = diff.split("\0");
  const changes = new Map<string, string>();

  for (let index = 0; index < fields.length - 1; index += 2) {
    const path = fields[index + 1];

    if (!path) throw new Error("Missing path in git diff");
    changes.set(path, fields[index]!);
  }

  if (!head) {
    for (const path of git("ls-files", "--others", "--exclude-standard", "-z").split("\0")) {
      if (path && !changes.has(path)) changes.set(path, "A");
    }
  }

  return changes;
}

export function ciFiles() {
  const { BASE, HEAD } = process.env;

  if (!BASE || !HEAD) throw new Error("Missing CI revisions");

  return changedFiles(BASE, HEAD);
}

function webSource(path: string) {
  if (!path.startsWith("apps/web/src/")) return false;

  if (path.endsWith(".svelte") || path.endsWith(".css")) return true;

  // Server code and worker entry points can also be loaded by another process.
  return (
    /^apps\/web\/src\/lib\/(features|shared)\/.+\.ts$/.test(path) &&
    !path.includes("/server/") &&
    !/\.(server|worker|d)\.ts$/.test(path)
  );
}

export function selectChecks(changes: Map<string, string>) {
  let web = false;
  let desktop = false;
  let mobile = false;
  let matched = false;
  const inputs = new Set<string>();

  const full = (reason: string) => {
    let native = false;
    let codexMatrix = false;

    for (const [changedPath] of changes) {
      if (isNativePath(changedPath)) native = true;

      if (isCodexMatrixPath(changedPath)) codexMatrix = true;
    }

    return {
      scope: "full",
      reason,
      web: false,
      desktop: false,
      mobile: false,
      native,
      codexMatrix: native && codexMatrix,
    } as const;
  };

  for (const [path, status] of changes) {
    if (path.startsWith(".github/")) return full(path);

    if (path.endsWith(".md") || /^docs\/.+\.(png|jpe?g|webp|gif|svg)$/.test(path)) continue;

    if (status === "D") {
      if (!isSafeClientDeletion(path)) return full(`${status} ${path}`);
    } else if (status !== "A" && status !== "M") {
      return full(`${status} ${path}`);
    }

    matched = true;

    // Deleted files are absent from disk; keep them out of test existence checks.
    if (status !== "D") inputs.add(path);

    if (
      path.startsWith("apps/mobile/") ||
      /^tests\/integration\/(mobile-.*|.*-mobile)\.test\.ts$/.test(path) ||
      /^scripts\/(mobile-(release|publish-update|version)\.sh|mobile-.*\.test\.ts|fixtures\/mobile-eas\.sh)$/.test(path)
    ) {
      mobile = true;
      inputs.add("scripts/channel-identity.test.ts");
    } else if (webSource(path)) {
      web = true;

      if (!path.endsWith(".css")) inputs.add("tests/integration/web-secrets.test.ts");
    } else if (/^apps\/web\/test\/.+\.test\.ts$/.test(path)) {
      continue;
    } else if (
      /^apps\/desktop\/src\/(controller|runtime\/)/.test(path) ||
      path === "apps/desktop/test/packaging.test.ts"
    ) {
      return full(path);
    } else if (
      /^apps\/desktop\/(src\/.+\.ts|test\/.+\.test\.ts)$/.test(path) ||
      /^tests\/integration\/desktop-.*\.test\.ts$/.test(path)
    ) {
      desktop = true;

      if (path === "apps/desktop/src/desktop-main.ts") inputs.add("scripts/channel-identity.test.ts");
    } else {
      return full(path);
    }

    if (/^apps\/[^/]+\/src\/.+\.(tsx?|m?js|svelte)$/.test(path)) inputs.add("tools/direct-inference.test.ts");
  }

  if (!matched) return { scope: "docs", web, desktop, mobile, native: false, codexMatrix: false } as const;

  return { scope: "clients", web, desktop, mobile, native: false, codexMatrix: false, inputs } as const;
}

if (import.meta.main) {
  const output = process.env["GITHUB_OUTPUT"];

  if (!output) throw new Error("Missing GITHUB_OUTPUT");
  const push = process.env["GITHUB_EVENT_NAME"] === "push";
  const base = process.env["BASE"];
  const changes = push && !base ? undefined : ciFiles();

  const checks =
    changes && (push || changes.size)
      ? selectChecks(changes)
      : ({
          scope: "full",
          reason: push ? "no verified baseline" : "empty PR diff",
          web: false,
          desktop: false,
          mobile: false,
          native: true,
          codexMatrix: true,
        } as const);

  console.log(
    checks.scope === "full"
      ? `Full CI required by ${checks.reason} (native=${checks.native}, codex_matrix=${checks.codexMatrix})`
      : `CI scope: ${checks.scope}`,
  );
  appendFileSync(
    output,
    `base=${base ?? ""}\nscope=${checks.scope}\nweb=${checks.web}\ndesktop=${checks.desktop}\nmobile=${checks.mobile}\nnative=${checks.native}\ncodex_matrix=${checks.codexMatrix}\n`,
  );
}
