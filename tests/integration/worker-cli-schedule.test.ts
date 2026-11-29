import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  CliInstallMethod,
  CommandSchema,
  DeviceLogin,
  InstallCliSchema,
  Provider,
  ProviderProfileKind,
  WorkerConfigSchema,
} from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import type { CheckClock } from "@canopy/domain/update-checks";
import { Journal } from "@canopy/worker/journal";
import { WorkerHost } from "@canopy/worker/runtime";
import { ManagedRuntime } from "effect";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AcpRegistry } from "../../apps/worker/src/acp-registry/index.ts";
import { CliTools } from "../../apps/worker/src/cli-tools/index.ts";
import type { CliProbe } from "../../apps/worker/src/cli-tools/discovery.ts";
import { resolveProfiles } from "../../apps/worker/src/providers/profiles.ts";
import { eventually } from "./support/gateway.ts";

class FakeClock implements CheckClock {
  time = 1_000;
  jobs = new Set<{ at: number; run: () => void }>();
  now = () => this.time;
  schedule(run: () => void, delay: number): () => void {
    const job = { at: this.time + delay, run };
    this.jobs.add(job);

    return () => this.jobs.delete(job);
  }
  async advance(minutes: number): Promise<void> {
    this.time += minutes * 60_000;

    for (const job of this.jobs)
      if (job.at <= this.time) {
        this.jobs.delete(job);
        job.run();
      }

    // Flush discovery, report serialization, and the timer's promise continuation.
    for (let i = 0; i < 30; i++) await Promise.resolve();
  }
}

test("real worker applies CLI interval changes, cancels old timers and Never, and stops on shutdown", async () => {
  const root = tempDir("canopy-cli-schedule-");
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
  const clock = new FakeClock();
  let probes = 0;

  const host = new WorkerHost({
    runtime,
    dataDir: root,
    clientVersion: "test",
    cliCheckClock: clock,
    // Config validation has its own device snapshot. Count discovery only when the timer requests a CLI report.
    probe: { which: () => null, version: () => undefined, realDirectory: () => undefined },
    cliProbe: {
      platform: "linux",
      home: root,
      docker: true,
      locate: () => {
        probes++;

        return [];
      },
      which: () => null,
      realpath: () => undefined,
      version: async () => ({ error: "not installed" }),
    },
  });

  const config = (minutes: number, version: bigint) =>
    create(WorkerConfigSchema, {
      version,
      cliUpdateCheckMinutes: minutes,
      claude: { enabled: false },
      codex: { enabled: false },
      grok: { enabled: false },
    });

  try {
    expect((await host.applyConfig(config(60, 1n))).applied).toBe(true);
    await clock.advance(59);
    expect(probes).toBe(0);
    await clock.advance(1);
    expect(probes).toBeGreaterThan(0);
    const before = probes;
    await host.applyConfig(config(0, 2n));
    await clock.advance(8 * 24 * 60);
    expect(probes).toBe(before);
    await host.applyConfig(config(360, 3n));
    await clock.advance(359);
    expect(probes).toBe(before);
    await clock.advance(1);
    expect(probes).toBeGreaterThan(before);
  } finally {
    await host.close();
    await runtime.dispose();
  }

  expect(clock.jobs.size).toBe(0);
});

function legacyAcpInstall(dataDir: string) {
  const release = join(realpathSync(dataDir), "acp-registry", "review", "1.0.0", "linux-x86_64", "a".repeat(64));
  const name = process.platform === "win32" ? "agent.cmd" : "agent";
  mkdirSync(join(release, "agent"), { recursive: true });
  writeFileSync(join(release, "entry.json"), JSON.stringify({ command: name }));
  const executable = join(release, "agent", name);
  writeFileSync(executable, process.platform === "win32" ? "@exit /b 1\r\n" : "#!/bin/sh\nexit 1\n", { mode: 0o700 });

  return executable;
}

function emptyDevice(home: string): CliProbe {
  return {
    platform: process.platform,
    home,
    docker: false,
    locate: () => [],
    which: () => null,
    realpath: realpathSync,
    version: async () => {
      throw new Error("Unexpected version probe of an ACP launcher");
    },
  };
}

test("legacy ACP installations report locally in manual-only mode and retain the last release after a failed check and restart", async () => {
  const root = tempDir("canopy-cli-acp-schedule-");
  const program = legacyAcpInstall(root);
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
  const clock = new FakeClock();
  const checks: string[] = [];
  let offline = false;
  let available = "2.0.0";

  const registry = new (class extends AcpRegistry {
    override async latest(id: string) {
      checks.push(id);

      if (offline) throw new Error("private transport diagnostic");

      return available;
    }
  })();

  const makeHost = () =>
    new WorkerHost({
      runtime,
      dataDir: root,
      clientVersion: "test",
      cliCheckClock: clock,
      acpRegistry: registry,
      probe: { which: () => null, version: () => undefined, realDirectory: () => undefined },
      cliProbe: emptyDevice(root),
    });

  const config = (minutes: number, version: bigint, deviceLogin = DeviceLogin.LINK) =>
    create(WorkerConfigSchema, {
      version,
      cliUpdateCheckMinutes: minutes,
      acp: { enabled: true, deviceLogin },
      profiles: [
        {
          id: "team",
          displayName: "Review agent",
          kind: ProviderProfileKind.NATIVE,
          providers: [Provider.ACP],
          executablePath: program,
        },
      ],
    });

  let host = makeHost();
  const row = () => host.cli.last?.tools?.find((entry) => entry.toolId === "team");

  const probe = (checkCliUpdates: boolean) =>
    host.handleCommand(
      create(CommandSchema, {
        commandId: crypto.randomUUID(),
        kind: { case: "probeProviders", value: { checkCliUpdates } },
      }),
    );

  try {
    await host.applyConfig(config(0, 5n));
    await clock.advance(8 * 24 * 60);
    expect(host.cli.last?.configVersion).toBe(5n);
    expect(row()).toMatchObject({
      method: CliInstallMethod.ACP_REGISTRY,
      label: "Review agent",
      path: program,
      version: "1.0.0",
    });
    expect(checks).toEqual([]);
    expect((await probe(false))?.ok).toBe(true);
    expect(checks).toEqual([]);
    expect((await probe(true))?.ok).toBe(true);
    expect(checks).toEqual(["review"]);
    expect(row()).toMatchObject({ latestVersion: "2.0.0", latestError: "" });
    await host.applyConfig(config(60, 6n));
    await clock.advance(3);
    expect((await probe(true))?.ok).toBe(true);
    offline = true;
    await clock.advance(59);
    expect((await probe(false))?.ok).toBe(true);
    expect(checks).toEqual(["review", "review"]);
    await clock.advance(1);
    expect(await eventually(async () => row()?.latestError, Boolean)).toContain("Could not check");
    expect(checks).toEqual(["review", "review", "review"]);
    await host.close();
    host = makeHost();
    await host.applyConfig(config(0, 7n));
    await clock.advance(8 * 24 * 60);
    expect(checks).toEqual(["review", "review", "review"]);
    expect(row()).toMatchObject({ latestVersion: "2.0.0", latestError: expect.stringContaining("Could not check") });
    await host.applyConfig(config(0, 8n, DeviceLogin.NONE));
    expect((await probe(true))?.ok).toBe(true);
    expect(row()).toMatchObject({ installable: false, updateSource: "" });
    expect(checks).toEqual(["review", "review", "review"]);

    await host.close();
    offline = false;
    available = "3.0.0";
    host = makeHost();
    await host.applyConfig(config(60, 9n));
    await host.cli.report();
    await clock.advance(0);
    expect(
      await eventually(
        async () => row()?.latestVersion,
        (v) => v === available,
      ),
    ).toBe("3.0.0");
    expect(checks).toHaveLength(4);

    // Five minutes remain until the stored deadline when this worker starts again.
    await clock.advance(50);
    await host.close();
    await clock.advance(5);
    available = "4.0.0";
    host = makeHost();
    await host.applyConfig(config(60, 10n));
    await host.cli.report();
    await clock.advance(4);
    expect(checks).toHaveLength(4);
    expect(row()?.latestVersion).toBe("3.0.0");
    await clock.advance(1);
    expect(
      await eventually(
        async () => row()?.latestVersion,
        (v) => v === available,
      ),
    ).toBe("4.0.0");
    expect(checks).toHaveLength(5);
  } finally {
    await host.close();
    await runtime.dispose();
  }
});

test("an ACP install waiting behind an alias cannot mutate a reassigned profile", async () => {
  const root = tempDir("canopy-cli-acp-queue-");
  const executablePath = legacyAcpInstall(root);
  const start = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const updates: string[] = [];
  const progress: string[] = [];
  let busy = "two";

  const tools = new CliTools({
    dataDir: root,
    probe: emptyDevice(root),
    configured: () => ({}),
    busy: (_provider, id) => (!id || id === busy ? 1 : 0),
    registry: {
      latest: async () => "2.0.0",
      update: async (_dir, executable) => {
        updates.push(executable);
        start.resolve();
        await release.promise;
        throw new Error("Installation failed");
      },
    },
    installed: async () => {},
    send: () => {},
    log: () => {},
    progress: (entry) => progress.push(entry.toolId ?? ""),
  });

  const configure = (version: bigint, alias: string) =>
    tools.configure(
      version,
      resolveProfiles(
        [
          { id: "one", path: executablePath },
          { id: "two", path: alias },
          { id: "independent", path: process.execPath },
        ].map(({ id, path }) => ({
          id,
          kind: "native",
          providers: ["acp"],
          runtime: { executablePath: path },
        })),
        ["acp"],
      ),
      0,
    );

  configure(1n, executablePath);
  const rows = (await tools.report()).tools ?? [];
  const first = rows.find((entry) => entry.toolId === "one");
  const second = rows.find((entry) => entry.toolId === "two");

  if (!first?.updateSource || !second?.updateSource) throw new Error("Both ACP aliases need an update source");
  expect(second.installResource).toBe(first.installResource);

  const install = (toolId: string, expectedSource: string) =>
    tools.start(
      create(InstallCliSchema, {
        installId: crypto.randomUUID(),
        provider: Provider.ACP,
        version: "2.0.0",
        upgradeOnly: true,
        toolId,
        expectedSource,
      }),
    );

  try {
    await expect(install("one", first.updateSource)).rejects.toMatchObject({ code: "CLI_TURNS_RUNNING" });
    busy = "independent";
    await install("one", first.updateSource);
    await start.promise;
    let sharedEntered = false;
    let independentEntered = false;

    const waiting = tools.settled(Provider.ACP, "two").then(() => {
      sharedEntered = true;
    });

    const allowed = tools.settled(Provider.ACP, "independent").then(() => {
      independentEntered = true;
    });

    expect(await eventually(async () => independentEntered, Boolean)).toBe(true);
    expect(sharedEntered).toBe(false);
    await install("two", second.updateSource);
    expect(updates).toEqual([executablePath]);
    configure(2n, process.execPath);
    release.resolve();
    await tools.settled(Provider.ACP);
    await Promise.all([waiting, allowed]);
    expect(updates).toEqual([executablePath]);
    expect(progress).toEqual(["one"]);
    const rebound = (await tools.report()).tools?.find((entry) => entry.toolId === "two");
    expect(rebound).toMatchObject({ path: process.execPath, installable: false, updateSource: "" });
    expect(rebound?.install).toBeUndefined();
    await expect(install("two", second.updateSource)).rejects.toMatchObject({ code: "CLI_SOURCE_CHANGED" });
  } finally {
    release.resolve();
    await tools.close();
  }
});

test("discovery crossing a configuration change cannot publish a removed ACP instance under the new version", async () => {
  const root = tempDir("canopy-cli-config-race-");
  const executablePath = legacyAcpInstall(root);
  const captured = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const sent: { version: bigint | undefined; profiles: string[] }[] = [];

  const tools = new CliTools({
    dataDir: root,
    probe: {
      ...emptyDevice(root),
      version: async () => {
        captured.resolve();
        await release.promise;

        return { line: "1.0.0" };
      },
    },
    configured: () => ({ codex: process.execPath }),
    busy: () => 0,
    installed: async () => {},
    log: () => {},
    progress: () => {},
    send: (report) =>
      sent.push({
        version: report.configVersion,
        profiles: report.tools?.flatMap((entry) => (entry.toolId ? [entry.toolId] : [])) ?? [],
      }),
  });

  tools.configure(
    4n,
    resolveProfiles([{ id: "previous", kind: "native", providers: ["acp"], runtime: { executablePath } }], ["acp"]),
    0,
  );
  const report = tools.report();

  try {
    await captured.promise;
    tools.configure(5n, [], 0);
    release.resolve();
    await report;
    expect(sent).toEqual([{ version: 5n, profiles: [] }]);
  } finally {
    release.resolve();
    await report;
    await tools.close();
  }
});
