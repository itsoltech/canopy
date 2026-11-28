import { expect, test } from "bun:test";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { CommandSchema, Provider, ProviderProfileKind, WorkerConfigSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { Journal } from "../journal/index.ts";
import { WorkerHost } from "./host.ts";

const temporary = tempDirs();

test("a pending provider refresh cannot reinstate an ACP command after its assignment was removed", async () => {
  const root = temporary("canopy-acp-refresh-");
  const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.db")));
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let pause = false;

  const host = new WorkerHost({
    runtime,
    dataDir: root,
    clientVersion: "test",
    deviceHomes: { claude: join(root, "claude"), codex: join(root, "codex") },
    cliProbe: {
      platform: process.platform,
      docker: false,
      home: root,
      locate: (name) => (name === "codex" ? [{ path: join(root, name), broken: false }] : []),
      which: () => null,
      realpath: (path) => path,
      version: async () => {
        if (pause) {
          pause = false;
          entered.resolve();
          await release.promise;
        }

        return { line: "codex-cli 0.170.0" };
      },
    },
  });

  let refresh: ReturnType<WorkerHost["handleCommand"]> | undefined;

  try {
    const old = create(WorkerConfigSchema, {
      version: 1n,
      acp: { enabled: true },
      profiles: [
        {
          id: "removed",
          kind: ProviderProfileKind.NATIVE,
          providers: [Provider.ACP],
          executablePath: join(root, "agent"),
        },
      ],
    });

    expect((await host.applyConfig(old)).applied).toBe(true);
    pause = true;
    refresh = host.handleCommand(
      create(CommandSchema, {
        commandId: crypto.randomUUID(),
        kind: { case: "probeProviders", value: {} },
      }),
    );
    await Promise.race([
      entered.promise,
      refresh.then(() => {
        throw new Error("Expected a pending CLI probe");
      }),
    ]);
    expect((await host.applyConfig(create(WorkerConfigSchema, { version: 2n }))).applied).toBe(true);
    release.resolve();
    expect((await refresh)?.ok).toBe(true);
    expect(host.config?.version).toBe(2n);
    expect(host.config?.profiles.some((profile) => profile.config.id === "removed")).toBe(false);
  } finally {
    release.resolve();
    await refresh?.catch(() => undefined);
    await host.close();
    await runtime.dispose();
  }
});
