import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });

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
  const inputs = new Set<string>();
  const full = (reason: string) => ({ scope: "full", reason, web: false, desktop: false }) as const;

  for (const [path, status] of changes) {
    if (path.startsWith(".github/")) return full(path);

    if (path.endsWith(".md") || /^docs\/.+\.(png|jpe?g|webp|gif|svg)$/.test(path)) continue;

    if (status !== "A" && status !== "M") return full(`${status} ${path}`);

    inputs.add(path);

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

  if (!inputs.size) return { scope: "docs", web, desktop } as const;

  return { scope: "clients", web, desktop, mobile, inputs } as const;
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
        } as const);

  console.log(checks.scope === "full" ? `Full CI required by ${checks.reason}` : `CI scope: ${checks.scope}`);
  appendFileSync(output, `base=${base ?? ""}\nscope=${checks.scope}\nweb=${checks.web}\ndesktop=${checks.desktop}\n`);
}
