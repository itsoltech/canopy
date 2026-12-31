import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { clone, create, toJson } from "@bufbuild/protobuf";
import { connectors, ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { GatewayStore } from "@canopy/gateway/store";
import { eligibleSourceAccounts } from "@canopy/domain/source-access";
import { skillChanges } from "@canopy/domain/skill-source";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { AgentEnvironment } from "../../apps/gateway/src/agent-environment/service.ts";
import { eventually, failure } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { librarySkill, skillMachine } from "./support/agent-skills.ts";
import { skillRegistry, sourceRepository, sourceGitHttp } from "./support/skill-sources.ts";
import { ConnectorStore } from "../../apps/gateway/src/connectors/store.ts";

const root = tempDir("canopy-skill-sources-");
const repo = sourceRepository(root, "collection");
const broken = sourceRepository(root, "broken");
const mixed = sourceRepository(root, "mixed");
const registry = skillRegistry();
const gitHttp = sourceGitHttp(root);
const reviewDescription = "Review each patch carefully. ".repeat(50).trimEnd();
const reviewDocument = `---\nname: review\ndescription: ${reviewDescription}\n---\nFirst reviewed version.\n`;
let gateway: Awaited<ReturnType<typeof startScriptedSqliteTestGateway>>;
let machine: Awaited<ReturnType<typeof skillMachine>>;
let firstCommit: string;
let id = "";
const snapshot = () => gateway.api.getAgentEnvironment({});
const current = async () => (await snapshot()).skills.find((s) => s.id === id)!;

const preview = (
  command = "npx skills@1.7.6 add fixture/collection --skill review tests --agent claude-code codex -g --copy -y",
  credentialAccountId = "",
) => gateway.api.previewSkillSource({ command, credentialAccountId });

beforeAll(async () => {
  repo.skill("skills/review", "review");
  repo.file("skills/review/SKILL.md", reviewDocument);
  repo.skill("skills/testing", "tests");
  repo.file("skills/broken/SKILL.md", "---\nname: broken\ndescription: Use these variants: first and second.\n---\n");
  repo.file("website/favicon@2x.png", "Unrelated website asset");
  repo.file("LICENSE", "MIT fixture license");
  firstCommit = repo.commit();
  broken.skill("skills/bad", "bad");
  broken.commit();
  gateway = await startScriptedSqliteTestGateway({
    skillSources: {
      fixtureRepo: (url) => {
        if (url === "https://github.com/fixture/collection.git") return `${gitHttp.url}/collection.git`;

        if (url === "https://github.com/fixture/mixed.git") return `${gitHttp.url}/mixed.git`;

        if (url === "https://example.invalid/repo.git") return broken.bare;

        return undefined;
      },
      registryBaseUrl: registry.url,
    },
  });
  machine = await skillMachine(gateway, root, "source-computer");

  // Wait for `environment.connected()` to persist automatic tags and complete the initial sync/report,
  // because `snapshot()` exposes live `skillsSupported` from the Hello before that transaction bumps `revision`.
  const settled = (s: Awaited<ReturnType<typeof snapshot>>) =>
    s.workers.some(
      (w) =>
        w.workerId === machine.workerId &&
        w.skillsSupported &&
        w.automaticTags.length > 0 &&
        w.report?.revision === s.revision,
    );

  expect(settled(await eventually(snapshot, settled))).toBe(true);
}, 60_000);

afterAll(async () => {
  await registry.stop();
  await gitHttp.stop();

  if (machine) {
    machine.link.close();
    await machine.serving;
    await machine.host.close();
    await machine.runtime.dispose();
  }

  if (gateway) await gateway.close();
});

async function installed(text: string) {
  const state = await eventually(
    snapshot,
    (s) => s.workers.find((w) => w.workerId === machine.workerId)?.report?.revision === s.revision,
  );

  expect(
    state.workers
      .find((w) => w.workerId === machine.workerId)
      ?.report?.skills.some((f) => f.skillId === id && f.status === "applied"),
  ).toBe(true);
  expect(readFileSync(join(machine.dataDir, "codex-home/skills/review/SKILL.md"), "utf8")).toContain(text);
}

describe("gateway skill source resolution and maintenance", () => {
  test("pasted multi-skill command previews exact files, commit and executable flags without writes; owner confirms frozen artifacts", async () => {
    const before = await snapshot();
    const resolved = await preview();
    expect(resolved.skills.map((s) => s.artifact?.name)).toEqual(["review", "tests"]);
    expect(resolved.source?.commit).toBe(firstCommit);
    expect(resolved.harnesses).toEqual(["claude", "codex"]);
    expect(resolved.deviceHome).toBe(true);
    const artifact = resolved.skills[0]?.artifact;
    expect(artifact?.description).toBe(`${reviewDescription.slice(0, 1023).trimEnd()}…`);
    expect(artifact?.files.find((f) => f.path === "scripts/check.sh")?.executable).toBe(true);
    expect(artifact?.files.some((f) => f.path.endsWith("favicon@2x.png"))).toBe(false);
    expect(resolved.notices.some((notice) => notice.includes("skills/broken/SKILL.md"))).toBe(true);
    expect(await failure(preview("fixture/collection/skills/broken"))).toContain("invalid YAML");
    expect((await snapshot()).revision).toBe(before.revision);
    expect(before.skills.length).toBe(0);
    repo.git("rm", "skills/broken/SKILL.md", "website/favicon@2x.png");
    repo.skill("skills/review", "review", "Moved before confirmation.");
    repo.commit();

    const added = await gateway.api.addSkillSource({
      previewId: resolved.id,
      paths: resolved.skills.map((s) => s.path),
      assignment: librarySkill(),
      expectedRevision: before.revision,
    });

    id = added.skills.find((s) => s.artifact?.name === "review")!.id;
    expect((await current()).source?.commit).toBe(firstCommit);
    expect((await current()).source?.autoUpdate).toBe(false);
    await installed("First reviewed version.");
    expect(readFileSync(join(machine.dataDir, "codex-home/skills/review/SKILL.md"), "utf8")).toBe(reviewDocument);
    expect(
      await failure(
        gateway.api.addSkillSource({
          previewId: resolved.id,
          paths: ["skills/review"],
          assignment: librarySkill(),
          expectedRevision: added.revision,
        }),
      ),
    ).toContain("Preview expired");
  });

  test("detects upstream changes, exposes script-aware diff, applies reviewed candidate through reconcile and rolls back with provenance", async () => {
    const before = await current();
    repo.file("skills/review/scripts/check.sh", "#!/bin/sh\nprintf 'changed'\n");
    const nextCommit = repo.commit();
    const update = await gateway.api.checkSkillSource({ id });
    expect(update.source?.commit).toBe(nextCommit);
    expect((await current()).source?.availableCommit).toBe(nextCommit);
    const changes = skillChanges(before.artifact!, update.skills[0]!.artifact!);
    expect(changes).toEqual(
      expect.arrayContaining([
        { path: "SKILL.md", kind: "modified", script: false },
        { path: "scripts/check.sh", kind: "modified", script: true },
      ]),
    );
    expect((await current()).version).toBe(1n);

    const applied = await gateway.api.applySkillSource({
      id,
      previewId: update.id,
      expectedRevision: (await snapshot()).revision,
    });

    expect(applied.skills.find((s) => s.id === id)?.version).toBe(2n);
    await installed("Moved before confirmation.");
    const rollback = clone(ui.LibrarySkillSchema, await current());
    rollback.version = 1n;

    const result = await gateway.api.saveLibrarySkill({
      skill: rollback,
      expectedRevision: (await snapshot()).revision,
    });

    expect(result.skills.find((s) => s.id === id)?.source?.commit).toBe(firstCommit);
    expect(result.skills.find((s) => s.id === id)?.source?.pinned).toBe(true);
    await installed("First reviewed version.");
    expect(
      await failure(gateway.api.applySkillSource({ id, previewId: update.id, expectedRevision: result.revision })),
    ).toContain("Preview expired");
  });

  test("periodic checks survive service recreation; pin pauses them; auto-update accepts docs and holds executable changes for review", async () => {
    const pinned = await current();
    await gateway.core.environment.sources.tick();
    expect((await current()).version).toBe(1n);
    const edited = clone(ui.LibrarySkillSchema, pinned);
    edited.source!.pinned = false;
    edited.source!.autoUpdate = true;
    await gateway.api.saveLibrarySkill({ skill: edited, expectedRevision: (await snapshot()).revision });
    // The candidate contains a changed executable script: opt-in must not bypass its review.
    await gateway.core.environment.sources.tick();
    expect((await current()).version).toBe(1n);
    expect((await current()).source?.availableCommit).not.toBe("");
    const update = await gateway.api.checkSkillSource({ id });
    await gateway.api.applySkillSource({ id, previewId: update.id, expectedRevision: (await snapshot()).revision });
    repo.file("skills/review/README.md", "Updated usage instructions.");
    repo.commit();
    const restarted = new AgentEnvironment({ ...gateway.core.environment.options });
    await restarted.sources.tick(Date.now() + 3601_000);
    expect((await current()).version).toBe(4n);
    expect((await current()).artifact?.files.some((f) => f.path === "README.md")).toBe(true);
    await installed("Moved before confirmation.");
  });

  test("skills.sh references use the local catalog without executing its payload; subpaths, refs, root preference and skills.sh.json discovery work", async () => {
    const before = registry.requests("review");
    // Local port probes must not count as catalog lookups; duplicate lookups during this preview still fail.
    expect((await fetch(registry.url)).status).toBe(404);
    const catalog = await preview("https://skills.sh/fixture/collection/review");
    expect(registry.requests("review") - before).toBe(1);
    expect(catalog.skills.map((s) => s.artifact?.name)).toEqual(["review"]);
    registry.hostile(true);
    expect(await failure(preview("https://skills.sh/fixture/collection/review"))).toContain("catalog");
    registry.hostile(false);
    expect((await preview("bunx skills add fixture/collection/skills/review --skill review")).skills.length).toBe(1);
    expect(
      (await preview(`https://github.com/fixture/collection/tree/${firstCommit}/skills/review`)).source?.commit,
    ).toBe(firstCommit);
    expect((await preview(`fixture/collection#${firstCommit}@review`)).skills[0]?.artifact?.name).toBe("review");
    repo.git("tag", "fixture-v1", firstCommit);
    repo.git("push", "origin", "refs/tags/fixture-v1");
    expect((await preview("fixture/collection#fixture-v1@review")).source?.commit).toBe(firstCommit);
    repo.skill("extra/team", "team");
    repo.file("skills.sh.json", '{"paths":["./extra"]}');
    repo.commit();
    expect((await preview("fixture/collection")).skills.map((s) => s.artifact?.name)).toContain("team");
    repo.skill("root", "root");
    repo.file("SKILL.md", "---\nname: collection-root\ndescription: Root skill.\n---\nRoot skill content.\n");
    repo.commit();
    expect((await preview("fixture/collection")).skills.map((s) => s.artifact?.name)).toEqual(["collection-root"]);
    expect((await preview("npx skills add fixture/collection --full-depth")).skills.length).toBeGreaterThan(1);
  });

  test("owner scoping covers previews, credentials, update operations and immutable versions; credentials never enter snapshots, frozen artifacts, worker reports or audit", async () => {
    const secret = `fixture-${Bun.randomUUIDv7()}`;
    gitHttp.expect(`Basic ${Buffer.from(`x-access-token:${secret}`).toString("base64")}`);

    const account = await gateway.runtime.runPromise(
      ConnectorStore.use((s) =>
        s.save(
          gateway.userId,
          create(connectors.SaveConnectorAccountRequestSchema, {
            name: "Source access",
            connectorType: "github",
            authKind: "headers",
            token: secret,
          }),
        ),
      ),
    );

    const { accounts } = await gateway.api.listConnectors({});
    const command = "npx skills add fixture/collection/skills/review";
    expect(eligibleSourceAccounts(command, "skill", accounts).map((a) => a.id)).toEqual([account.id]);
    expect(
      eligibleSourceAccounts("/plugin marketplace add https://example.invalid/repo.git", "marketplace", accounts),
    ).toHaveLength(0);

    const resolved = await preview(command, account.id);
    expect(gitHttp.authenticated()).toBe(true);

    const user = await gateway.runtime.runPromise(
      GatewayStore.use((s) => s.ensureUser("other-source@example.invalid", "Other")),
    );

    const other = new AgentEnvironment({ ...gateway.core.environment.options, userId: user });
    expect(
      await failure(
        other.sources.preview(
          create(ui.PreviewSkillSourceRequestSchema, {
            command: "fixture/collection",
            credentialAccountId: account.id,
          }),
        ),
      ),
    ).toContain("connected account hasn't arrived on this computer");
    expect(await failure(other.sources.db.load(resolved.id))).toContain("not found");
    expect(await failure(other.sources.check(create(ui.CheckSkillSourceRequestSchema, { id })))).toContain("not found");
    expect(
      await failure(other.sources.apply(create(ui.ApplySkillSourceRequestSchema, { id, previewId: resolved.id }))),
    ).toContain("not found");
    expect(await failure(preview("https://example.invalid/repo.git", account.id))).toContain("connector");
    expect(JSON.stringify(toJson(ui.SkillSourcePreviewSchema, resolved))).not.toContain(secret);
    expect(JSON.stringify(toJson(ui.AgentEnvironmentSnapshotSchema, await snapshot()))).not.toContain(secret);

    const stored = await gateway.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{
          text: string;
        }>`SELECT preview AS text FROM agent_skill_source_previews UNION ALL SELECT artifact FROM agent_skill_versions UNION ALL SELECT details FROM audit_log`;
      }),
    );

    expect(stored.every((r) => !r.text.includes(secret))).toBe(true);

    const sameOrigin = await gateway.runtime.runPromise(
      ConnectorStore.use((s) =>
        s.save(
          gateway.userId,
          create(connectors.SaveConnectorAccountRequestSchema, {
            name: "Same-origin access",
            connectorType: "custom",
            url: "https://github.com/",
            authKind: "headers",
            token: secret,
          }),
        ),
      ),
    );

    expect((await preview("fixture/collection/skills/review", sameOrigin.id)).source?.commit).not.toBe("");
    await gateway.runtime.runPromise(ConnectorStore.use((s) => s.disconnect(gateway.userId, account.id)));
    expect(
      await failure(
        gateway.api.addSkillSource({
          previewId: resolved.id,
          paths: ["skills/review"],
          assignment: librarySkill(),
          expectedRevision: (await snapshot()).revision,
        }),
      ),
    ).toContain("connector");
  });

  test("a GitHub blob link selects one complete skill and tracks its ref despite unrelated symlinks and submodules", async () => {
    const url = "https://github.com/fixture/mixed";
    const path = "plugins/tools/skills/inspect";
    const link = `${url}/blob/release/${path}`;
    mixed.git("-C", mixed.bare, "config", "uploadpack.allowFilter", "true");
    mixed.skill(path, "inspect");
    mixed.skill(`${path}-extra`, "extra");
    mixed.file("LICENSE", "Fixture license");
    const base = mixed.commit();

    const submodule = (folder: string) => {
      // Preserve the gitlink when the fixture stages the worktree, without initializing a submodule.
      mkdirSync(join(mixed.work, folder));
      mixed.git("update-index", "--add", "--cacheinfo", `160000,${base},${folder}`);
    };

    symlinkSync("LICENSE", join(mixed.work, "NOTES.md"));
    symlinkSync("../../outside", join(mixed.work, `${path}-extra/escape`));
    submodule("harness");
    const commit = mixed.commit();
    mixed.git("push", "origin", "HEAD:release");

    const result = await preview(link);
    expect(result.source).toMatchObject({ ref: "release", path, commit });
    expect(result.skills.map((s) => s.path)).toEqual([path]);
    expect(result.skills[0]?.artifact?.files.map((f) => f.path)).toEqual(["SKILL.md", "scripts/check.sh"]);
    expect(result.license).toBe("Fixture license");
    expect((await preview(`${link}/SKILL.md`)).skills).toEqual(result.skills);
    expect((await preview(`npx skills add ${url} --skill inspect`)).skills).toEqual(result.skills);

    const added = await gateway.api.addSkillSource({
      previewId: result.id,
      paths: [path],
      assignment: { ...librarySkill(), name: "Inspect" },
      expectedRevision: (await snapshot()).revision,
    });

    const saved = added.skills.find((s) => s.artifact?.name === "inspect");

    if (!saved) throw new Error("Missing imported skill");
    expect(saved.source).toMatchObject({ ref: "release", path, commit });
    mixed.skill(path, "inspect", "Revised instructions.");
    const update = mixed.commit();
    mixed.git("push", "origin", "HEAD:release");
    // Only main now contains a submodule in the skill. Updates must stay on release.
    submodule(`${path}/nested`);
    mixed.commit();
    expect((await gateway.api.checkSkillSource({ id: saved.id })).source?.commit).toBe(update);

    expect(await failure(preview(url))).toContain("symlinks");
    expect(await failure(preview(`${url}/blob/main/plugins/tools/skills/SKILL.md`))).toContain("SKILL.md");
    expect(await failure(preview(`${url}/tree/main/harness/skills`))).toContain("submodules");
    expect(await failure(preview(`${url}/tree/main/${path}-extra`))).toContain("symlinks");
    expect(await failure(preview(`${url} --skill extra`))).toContain("symlinks");
    expect(await failure(preview(`${url}/tree/main/${path}`))).toContain("submodules");
  }, 30_000);

  test("closed parser and fetch boundary reject hostile commands, local protocols, metadata hosts and malformed trees without environment mutations", async () => {
    const before = await snapshot();

    for (const command of [
      "npx skills add fixture/collection; touch /tmp/pwn",
      "bunx skills add $(id)",
      "npx skills add fixture/collection | cat",
      "npx other add fixture/collection",
      "npx skills add fixture/collection --dangerous",
      "file:///etc",
      "git@github.com:fixture/repo",
      "https://user:secret@github.com/fixture/repo",
      "https://127.0.0.1/repo.git",
      "https://169.254.169.254/repo.git",
      "fixture/collection/../escape",
      "npx skills add 'fixture/collection",
    ]) {
      expect(await failure(preview(command))).not.toBe("");
    }

    broken.file("skills/bad/diagram@2x.png", "Nonportable skill asset");
    broken.commit();
    expect(await failure(preview("https://example.invalid/repo.git"))).not.toBe("");
    broken.git("rm", "skills/bad/diagram@2x.png");
    broken.file("skills/bad/oversized.bin", new Uint8Array(1024 * 1024 + 1));
    broken.commit();
    expect(await failure(preview("https://example.invalid/repo.git"))).toContain("limit");
    broken.git("rm", "skills/bad/oversized.bin");
    symlinkSync("../../outside", join(broken.work, "skills/bad/escape"));
    broken.commit();
    expect(await failure(preview("https://example.invalid/repo.git"))).toContain("symlinks");
    const requests: string[] = [];

    const dumb = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        requests.push(path);

        return new Response(path.endsWith("/HEAD") ? "ref: refs/heads/main\n" : `${firstCommit}\trefs/heads/main\n`, {
          headers: { "content-type": "text/plain" },
        });
      },
    });

    const isolated = new AgentEnvironment({
      ...gateway.core.environment.options,
      sources: { fixtureRepo: () => `${dumb.url.origin}/repo.git` },
    });

    try {
      expect(
        await failure(
          isolated.sources.preview(create(ui.PreviewSkillSourceRequestSchema, { command: "fixture/collection" })),
        ),
      ).not.toBe("");
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.every((path) => path.endsWith("/info/refs") || path.endsWith("/HEAD"))).toBe(true);
    } finally {
      await isolated.sources.stop();
      await dumb.stop(true);
    }

    expect((await snapshot()).revision).toBe(before.revision);
  });

  test("shutdown cancels and drains a stalled source fetch without saving a preview or leaving its temporary repository", async () => {
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();

    const stalled = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        started.resolve();

        return response.promise;
      },
    });

    const environment = new AgentEnvironment({
      ...gateway.core.environment.options,
      sources: {
        fixtureRepo: () => `${stalled.url.origin}/collection.git`,
      },
    });

    const before = await snapshot();

    const resolving = failure(
      environment.sources.preview(create(ui.PreviewSkillSourceRequestSchema, { command: "fixture/collection" })),
    );

    try {
      await started.promise;
      expect(
        await failure(
          environment.sources.preview(create(ui.PreviewSkillSourceRequestSchema, { command: "fixture/collection" })),
        ),
      ).toContain("already being resolved");
      await environment.sources.stop();
      expect(await resolving).not.toBe("");
      expect((await snapshot()).revision).toBe(before.revision);
    } finally {
      response.resolve(new Response("Stopped", { status: 503 }));
      await stalled.stop(true);
      await environment.sources.stop();
    }
  });

  test("a command with --skill imports only the named skill from a repository over the full-preview limit", async () => {
    repo.git("-C", repo.bare, "config", "uploadpack.allowFilter", "true");
    repo.skill("skills/release", "app-release");
    repo.skill("skills/other", "other");

    for (let index = 0; index < 4; index++) {
      const asset = new Uint8Array(13 * 1024 * 1024);
      asset[0] = index;
      repo.file(`skills/other/resources/asset-${index}.bin`, asset);
    }

    const commit = repo.commit();
    const url = "https://github.com/fixture/collection";
    expect(await failure(preview(url))).toContain("50 MiB");

    const resolved = await preview(`npx skills add ${url} --skill app-release`);
    expect(resolved.source?.commit).toBe(commit);
    expect(resolved.skills.map((s) => [s.path, s.artifact?.name])).toEqual([["skills/release", "app-release"]]);
    expect(resolved.skills[0]?.artifact?.files.some((file) => file.path === "scripts/check.sh")).toBe(true);
    const before = await snapshot();

    const add = (paths: string[]) =>
      gateway.api.addSkillSource({
        previewId: resolved.id,
        paths,
        assignment: librarySkill(),
        expectedRevision: before.revision,
      });

    expect(await failure(add(["skills/release", "skills/other"]))).toContain("Select skills from an import preview");
    const added = await add(["skills/release"]);
    const imported = added.skills.filter((s) => !before.skills.some((previous) => previous.id === s.id));
    expect(imported.map((s) => s.artifact?.name)).toEqual(["app-release"]);
    const importedId = imported[0]!.id;
    await eventually(snapshot, (state) =>
      state.workers.some(
        (worker) =>
          worker.workerId === machine.workerId &&
          worker.report?.revision === state.revision &&
          worker.report.skills.some((skill) => skill.skillId === importedId && skill.status === "applied"),
      ),
    );
    expect((await gateway.api.checkSkillSource({ id: importedId })).source?.commit).toBe(commit);
  }, 30_000);
});
