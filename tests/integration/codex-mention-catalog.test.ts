import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { MentionKind, Provider, ui } from "@canopy/contracts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";

test("Codex lists skills while a marketplace is stalled and offers its plugins on the next read", async () => {
  const f = await startSqliteInstanceFixture();
  const releasePlugins = () => writeFileSync(join(f.dir, "release-mention-plugins"), "");

  try {
    await f.save(Provider.CODEX, "mention-catalog");
    const thread = await f.thread(Provider.CODEX);
    const { api } = f.gw;
    const scope = { workspaceId: thread.workspaceId, provider: Provider.CODEX };

    const list = (scope: MessageInitShape<typeof ui.MentionScopeSchema>, refresh = false) =>
      api.listMentionCatalog({ scope, refresh }, { timeoutMs: 6_000 });

    const names = ({ catalog }: ui.ListMentionCatalogResponse) =>
      catalog?.entries.filter(({ kind }) => kind !== MentionKind.COMMAND).map(({ name }) => name);

    // Both composers resolve to the same worker folder, even before a thread exists.
    const [draft, existing] = await Promise.all([list(scope), list({ threadId: thread.id })]);
    expect(names(draft)).toEqual(["fixture-skill"]);
    expect(names(existing)).toEqual(["fixture-skill"]);
    expect(draft.catalog?.notes).toContain("plugins: still loading");
    expect(f.records().filter(({ event }) => event === "plugin/list")).toHaveLength(1);

    releasePlugins();
    expect(names(await list(scope, true))).toEqual(["fixture-skill", "fixture-plugin"]);

    // An actual skills error is not a successful empty catalog. The same draft can try again.
    const cwd = join(thread.cwd, "child");
    mkdirSync(cwd);
    const marker = join(cwd, "fail-skills");
    writeFileSync(marker, "");
    await expect(
      f.gw.core.listMentionCatalog(create(ui.ListMentionCatalogRequestSchema, { scope: { ...scope, cwd } })),
    ).rejects.toThrow("Fixture could not list skills.");
    rmSync(marker);
    expect(names(await list({ ...scope, cwd }))).toEqual(["fixture-skill", "fixture-plugin"]);
  } finally {
    releasePlugins();
    await f.close();
  }
}, 25_000);
