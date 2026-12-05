import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { nightlyReleaseScope } from "./nightly-release-scope.ts";

const makeTemp = tempDirs();

function fixture() {
  const cwd = makeTemp("canopy-nightly-scope-");
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });

  git("init", "-q");
  git("config", "user.name", "Release fixture");
  git("config", "user.email", "release@example.invalid");
  git("config", "core.hooksPath", ".git/no-hooks");
  git("config", "commit.gpgSign", "false");
  git("config", "tag.gpgSign", "false");

  const commit = (paths: string[]) => {
    for (const path of paths) {
      const file = join(cwd, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `content of ${path}\n`);
    }

    git("add", ".");
    git("commit", "-qm", "fixture release input");

    return git("rev-parse", "HEAD").trim();
  };

  commit(["apps/desktop/src/utility.ts"]);
  git("tag", "v0.13.0-nightly.1");

  return { git, commit };
}

function complete(tag = "v0.13.0-nightly.1") {
  return {
    tag_name: tag,
    draft: false,
    prerelease: true,
    published_at: "2026-12-05T00:00:00Z",
    assets: ["manifest.json", "checksums.txt", "nightly.yml", "nightly-mac.yml", "nightly-linux.yml"].map((name) => ({
      name,
      state: "uploaded",
    })),
  };
}

test("Nightly skips desktop and server artifacts only for a mobile delta from a complete release", () => {
  const { git, commit } = fixture();
  const docs = commit(["docs/mobile.md"]);
  const mobile = commit(["apps/mobile/src/Screen.tsx"]);
  const shared = commit(["packages/domain/src/usage-summary.ts"]);

  expect(nightlyReleaseScope(docs, [complete()], git)).toBe("full");
  expect(nightlyReleaseScope(mobile, [complete()], git)).toBe("mobile-only");
  expect(nightlyReleaseScope(shared, [complete()], git)).toBe("full");
  expect(nightlyReleaseScope(mobile, [], git)).toBe("full");
});

test("a reserved or incomplete Nightly cannot hide earlier changes to Desktop", () => {
  const { git, commit } = fixture();

  commit(["apps/desktop/src/updater.ts"]);
  git("tag", "v0.13.0-nightly.2");
  const mobile = commit(["apps/mobile/src/Screen.tsx"]);
  const newer = complete("v0.13.0-nightly.2");

  expect(nightlyReleaseScope(mobile, [complete(), { ...newer, draft: true }], git)).toBe("full");
  expect(nightlyReleaseScope(mobile, [complete(), { ...newer, assets: newer.assets.slice(0, 3) }], git)).toBe("full");
  expect(nightlyReleaseScope(mobile, [complete(), newer], git)).toBe("mobile-only");
});

test("moving a file from Desktop into Mobile still requires a full Nightly", () => {
  const { git, commit } = fixture();

  commit(["apps/mobile/src/index.ts"]);
  git("mv", "apps/desktop/src/utility.ts", "apps/mobile/src/utility.ts");
  git("commit", "-qm", "move utility to mobile");

  expect(nightlyReleaseScope(git("rev-parse", "HEAD").trim(), [complete()], git)).toBe("full");
});
