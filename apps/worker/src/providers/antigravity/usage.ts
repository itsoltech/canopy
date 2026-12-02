import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ProviderUsageSnapshotSchema, type ProviderUsageSnapshot } from "@canopy/contracts";
import { accountText } from "@canopy/domain/provider-accounts";
import { isUsageResetPlausible } from "@canopy/domain/provider-usage";
import { runProcess } from "@canopy/process-governor";
import { z } from "zod";
import { antigravityEnvironment, type AntigravityInstance } from "./launch.ts";

const bucket = z.object({
  id: z.string().optional(),
  name: z.string(),
  disabled: z.boolean().optional(),
  remaining_fraction: z.number().min(0).max(1).nullish().catch(undefined),
  reset_time: z.iso.datetime({ offset: true }).optional().catch(undefined),
});

const usage = z.object({
  status: z.literal("SUCCESS"),
  command: z.object({
    name: z.literal("usage"),
    data: z.object({ groups: z.array(z.object({ name: z.string(), buckets: z.array(bucket) })) }),
  }),
});

export function supportsAntigravityUsage(version: string | undefined) {
  const match = /^1\.(\d+)\.(\d+)$/.exec(version ?? "");

  return Boolean(match && (Number(match[1]) > 5 || (Number(match[1]) === 5 && Number(match[2]) >= 22)));
}

function parseUsage(output: string, observed: number, secrets: readonly string[]): ProviderUsageSnapshot | undefined {
  const result = usage.safeParse(JSON.parse(output));

  if (!result.success) return undefined;

  const windows = result.data.command.data.groups.flatMap((group) =>
    group.buckets.flatMap((entry) => {
      if (entry.disabled || entry.remaining_fraction == null) return [];
      const name = accountText(entry.name, secrets);
      const groupName = accountText(group.name, secrets);

      const label = (groupName && groupName !== name ? [groupName, name].filter(Boolean).join(" · ") : name).slice(
        0,
        80,
      );

      if (!label) return [];

      const key = createHash("sha256")
        .update(JSON.stringify(entry.id || [group.name, entry.name]))
        .digest("hex")
        .slice(0, 24);

      const reset = Date.parse(entry.reset_time ?? "");

      return [
        {
          key: `antigravity_quota_${key}`,
          label,
          usedPercent: (1 - entry.remaining_fraction) * 100,
          reached: entry.remaining_fraction === 0,
          resetsAt: isUsageResetPlausible(reset, observed) ? timestampFromMs(reset) : undefined,
        },
      ];
    }),
  );

  return create(ProviderUsageSnapshotSchema, { observedAt: timestampFromMs(observed), windows });
}

async function readUsage(instance: AntigravityInstance, observed: number, signal: AbortSignal) {
  const cwd = await mkdtemp(join(tmpdir(), "canopy-antigravity-usage-"));
  const env = antigravityEnvironment(instance);
  const device = instance.baseEnv ?? process.env;

  // The standalone subcommand uses the device's default login directory and OS keyring.
  env["HOME"] = device["HOME"];
  env["USERPROFILE"] = device["USERPROFILE"];

  try {
    const result = await runProcess(
      { argv: [instance.executable, "usage", "--json"], cwd, env, timeoutMs: 8_000, maxBytes: 64 * 1024, signal },
      { kind: "probe" },
    );

    if (result.code === 0) return parseUsage(result.stdout, observed, Object.values(instance.profile.env));

    if (result.stderr.includes("Please sign in to view account usage."))
      return create(ProviderUsageSnapshotSchema, { observedAt: timestampFromMs(observed) });

    return undefined;
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}

/** Automatic reads coalesce and run at most once per minute per instance. Refresh bypasses the cooldown. */
export function antigravityUsageRefresh(
  instance: AntigravityInstance,
  report: (snapshot: ProviderUsageSnapshot) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let inFlight: Promise<void> | undefined;
  let queuedRefresh: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let forced = false;
  let next = 0;

  function refresh(force = false): Promise<void> {
    if (inFlight) {
      if (!force || forced) return inFlight;

      return (queuedRefresh ??= inFlight
        .then(() => refresh(true))
        .finally(() => {
          queuedRefresh = undefined;
        }));
    }

    const observed = Date.now();

    if (signal.aborted || (!force && observed < next)) return Promise.resolve();
    clearTimeout(timer);
    timer = undefined;
    forced = force;
    next = observed + 60_000;
    inFlight = readUsage(instance, observed, signal)
      .then((snapshot) => {
        if (snapshot && !signal.aborted) report(snapshot);
      })
      .catch(() => {})
      .finally(() => {
        inFlight = undefined;
      });

    return inFlight;
  }

  function afterTurn() {
    if (signal.aborted || timer) return;
    const delay = next - Date.now();

    if (delay <= 0) {
      void refresh();

      return;
    }

    timer = setTimeout(() => {
      timer = undefined;
      afterTurn();
    }, delay);
    timer.unref();
  }

  return {
    refresh,
    afterTurn,
    async close() {
      controller.abort();
      clearTimeout(timer);
      await (queuedRefresh ?? inFlight);
    },
  };
}
