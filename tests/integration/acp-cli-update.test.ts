import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { CliInstallMethod, PermissionMode, Provider, ProviderProfileKind } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { AcpRegistry } from "../../apps/worker/src/acp-registry/registry.ts";
import { registryUrl, type RegistryDownload } from "../../apps/worker/src/acp-registry/download.ts";
import { eventually, failure } from "./support/gateway.ts";
import { startInstanceFixture } from "./support/instance-fixture.ts";
import { snapshot } from "./support/thread-move.ts";

const product = "review-agent";
const profile = "review-account";
const versions = ["1.0.0", "2.0.0"];
const target = "linux-x86_64";

async function registryReleases() {
  const executable = process.platform === "win32" ? "review.cmd" : "review";
  const agent = new URL("../../apps/worker/src/providers/antigravity/fixtures/agent.ts", import.meta.url).href;
  const releases = new Map<string, Uint8Array>();

  const manifests = await Promise.all(
    versions.map(async (version) => {
      const script = `#!/usr/bin/env bun
import { join } from "node:path";
process.env.TEST_AGY_PROMPT_FILE = join(process.env.REVIEW_TRACE, "prompt-${version}.json");
await import(${JSON.stringify(agent)});
`;

      const files =
        process.platform === "win32"
          ? { [executable]: '@echo off\r\nbun "%~dp0review.mjs" %*\r\n', "review.mjs": script }
          : { [executable]: script };

      const bytes = await new Bun.Archive(files, { compress: "gzip" }).bytes();
      const url = `https://releases.example.org/review/${version}.tgz`;
      releases.set(url, bytes);

      const release = {
        version,
        distribution: {
          binary: {
            [target]: {
              archive: url,
              sha256: createHash("sha256").update(bytes).digest("hex"),
              cmd: "./" + executable,
              args: ["acp", "--process-per-session"],
            },
          },
        },
      };

      return [
        { ...release, id: product, name: "Review agent", description: "Reviews files" },
        { ...release, id: "format-agent", name: "Formatter", description: "Formats files" },
      ];
    }),
  );

  let current = 0;

  const open: RegistryDownload = async (url) => {
    const bytes =
      url === registryUrl
        ? Buffer.from(JSON.stringify({ version: "1.0.0", agents: manifests[current] }))
        : releases.get(url);

    if (!bytes) throw new Error("Unknown fixture release");

    return {
      status: 200,
      headers: new Headers(),
      close() {},
      body: (async function* () {
        yield bytes;
      })(),
    };
  };

  return {
    registry: new AcpRegistry(open, () => ({ target, npm: null, uv: null, python: null })),
    publishNext() {
      current = 1;
    },
  };
}

async function installProfile(
  fixture: Awaited<ReturnType<typeof startInstanceFixture>>,
  agentId: string,
  id: string,
  label: string,
) {
  const { api } = fixture.gw;
  const installed = await api.installAcpRegistryAgent({ workerId: fixture.workerId, agentId, version: "1.0.0" });

  await api.saveProviderInstance({
    create: true,
    harness: Provider.ACP,
    id,
    label,
    kind: ProviderProfileKind.NATIVE,
    runtime: {
      binaryPath: installed.executablePath,
      launchArgs: [...installed.launchArgs, "--gemini-dir", join(fixture.dir, "sessions", id)],
    },
    env: [{ name: "REVIEW_TRACE", value: fixture.dir }],
    workerIds: [fixture.workerId],
  });

  return installed;
}

test.skipIf(!dockerAvailable)(
  "an owner upgrades a managed ACP profile and resumes the same conversation on the installed release",
  async () => {
    const source = await registryReleases();
    const fixture = await startInstanceFixture(false, {}, { acpRegistry: source.registry });
    const { api } = fixture.gw;
    const { workerId } = fixture;
    const worker = async () => (await api.getOverview({})).workers.find((w) => w.id === workerId);
    const row = async (id = profile) => (await worker())?.cliTools.find((cli) => cli.tool?.toolId === id);

    try {
      await api.setWorkerCliUpdateSettings({
        workerId,
        intervalMinutes: 0,
        expectedConfigVersion: (await worker())!.configVersion,
      });

      const installed = await installProfile(fixture, product, profile, "Team reviewer");
      await installProfile(fixture, product, "second-reviewer", "Second reviewer");
      await installProfile(fixture, "format-agent", "formatter", "Formatter");

      expect(await eventually(row, (item) => item?.tool?.version === "1.0.0")).toMatchObject({
        tool: { agentId: product, label: "Team reviewer", method: CliInstallMethod.ACP_REGISTRY },
        updateAvailable: false,
      });

      const thread = await fixture.thread(Provider.ACP, profile);

      const send = async (text: string) => {
        const result = await api.sendMessage({
          threadId: thread.id,
          text,
          permissionMode: PermissionMode.ASK,
          clientRequestId: crypto.randomUUID(),
        });

        if (!result.turn) throw new Error("The gateway did not start the ACP turn");

        return result.turn.id;
      };

      const first = await send("Review with approval");

      const permission = await eventually(
        async () =>
          (await snapshot(fixture.gw, thread.id)).interactions.find(
            (item) => item.turnId === first && item.status === "pending",
          ),
        Boolean,
      );

      if (!permission) throw new Error("Missing review permission");

      source.publishNext();
      await api.checkCliUpdates({ workerId });
      const offer = await eventually(row, (item) => item?.latest?.version === "2.0.0");
      expect(offer).toMatchObject({ updateAvailable: true, latest: { version: "2.0.0" } });

      if (!offer?.tool?.updateSource) throw new Error("Missing update source on the ACP row");

      const update = {
        workerId,
        provider: Provider.ACP,
        toolId: profile,
        version: "2.0.0",
        expectedSource: offer.tool.updateSource,
        upgradeOnly: true,
      };

      expect(await failure(api.installCli(update))).toMatch(/running turn/i);
      const alias = await row("second-reviewer");
      const other = await row("formatter");

      expect(alias?.tool?.installResource).toBe(offer.tool.installResource);
      expect(other?.tool?.installResource).not.toBe(offer.tool.installResource);

      if (!alias?.tool?.updateSource || !other?.tool?.updateSource) throw new Error("Missing ACP update sources");
      expect(
        await failure(
          api.installCli({ ...update, toolId: "second-reviewer", expectedSource: alias.tool.updateSource }),
        ),
      ).toMatch(/running turn/i);
      expect(
        (await api.installCli({ ...update, toolId: "formatter", expectedSource: other.tool.updateSource })).started,
      ).toEqual([workerId]);
      expect(
        await eventually(
          () => row("formatter"),
          (item) => item?.tool?.version === "2.0.0",
        ),
      ).toMatchObject({
        tool: { version: "2.0.0" },
      });
      await api.answerInteraction({ requestId: permission.requestId, allow: false });
      expect((await fixture.finished(thread.id, first)).status).toBe("completed");
      expect(await Bun.file(join(fixture.dir, "prompt-1.0.0.json")).text()).toContain("Review with approval");

      expect((await api.installCli(update)).started).toEqual([workerId]);
      expect(await eventually(row, (item) => item?.tool?.install?.state === "succeeded", 15_000)).toMatchObject({
        tool: { version: "2.0.0" },
        updateAvailable: false,
      });

      const resumeConversation = async (prompt: string) => {
        const turn = await send(prompt);
        expect((await fixture.finished(thread.id, turn)).status).toBe("completed");
        const state = await snapshot(fixture.gw, thread.id);
        expect(state.thread?.providerThreadId).toBe(thread.providerThreadId);
        const reply = state.items.find((item) => item.turnId === turn && item.item?.content.case === "agentMessage");
        expect(reply?.item?.content.value).toMatchObject({ text: expect.stringMatching(/Restored: .*deny/) });
        expect(await Bun.file(join(fixture.dir, "prompt-2.0.0.json")).text()).toContain(prompt);
      };

      await resumeConversation("Resume after the update");
      await fixture.restartWorker();
      await resumeConversation("Resume after restarting the worker");

      const instance = (await api.listProviderInstances({})).instances.find((item) => item.id === profile);
      expect(instance?.runtime?.binaryPath).toBe(installed.executablePath);
    } finally {
      await fixture.close();
    }
  },
  60_000,
);
