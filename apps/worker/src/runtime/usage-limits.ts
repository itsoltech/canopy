import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import {
  ProviderUsageReportSchema,
  Provider,
  type CodexQuotaObservation,
  type ProviderUsageSnapshot,
} from "@canopy/contracts";
import { sanitizeProviderUsage, usageLimitCode, usageLimitFailure } from "@canopy/domain/provider-usage";
import { harnessOf } from "@canopy/domain/harnesses";
import type { ThreadEventInit } from "../journal/index.ts";
import type { ResolvedProfile } from "../providers/profiles.ts";
import { instanceKey, wantedRuntimes } from "./instance-runtimes.ts";
import type { HostContext } from "./host-context.ts";

export interface UsageObserver {
  report(snapshot: ProviderUsageSnapshot, quota?: CodexQuotaObservation | null): void;
  failure(init: ThreadEventInit): ThreadEventInit;
}

// A key or base URL replaces the device login: the harness then talks to an endpoint whose account is unknown.
const ENDPOINT_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "CODEX_API_KEY",
  "CODEX_BASE_URL",
  "CLIPROXY_API_KEY",
];

/**
 * Harness rate limits describe the signed-in plan only. Through a proxy, an API key or a custom endpoint they
 * belong to whatever account the endpoint picked, so they are neither shown nor stored (docs/provider-accounts.md).
 */
export function reportsPlanUsage(
  profiles: readonly ResolvedProfile[],
  baseEnv: Readonly<Record<string, string | undefined>>,
) {
  return (
    profiles.length > 0 &&
    profiles.every((p) => p.kind === "native" && !ENDPOINT_VARS.some((name) => p.env[name] || baseEnv[name]))
  );
}

/** Capture the runtime identity: a draining old home must never update a newly configured account. */
export function usageReporter(
  ctx: HostContext,
  provider: Provider,
  profileId: string,
  home: string,
  runtimeKey: string,
  plan: boolean,
) {
  const accountKey = createHash("sha256")
    .update(JSON.stringify([provider, profileId, home, runtimeKey]))
    .digest("hex");

  let latest: ProviderUsageSnapshot | undefined;
  const key = `${provider}/${profileId}`;

  const publish = () => {
    if (!latest || !plan) return;
    const version = ctx.state.config?.version;
    const harness = harnessOf(provider);

    if (!version || !harness || wantedRuntimes(ctx).get(instanceKey(harness, profileId))?.key !== runtimeKey) return;

    const report = create(ProviderUsageReportSchema, {
      provider,
      profileId,
      configVersion: version,
      accountKey,
      snapshot: latest,
    });

    ctx.state.usage.set(key, report);
    ctx.ops.send({ case: "providerUsage", value: report });
  };

  ctx.state.usageRefreshers.set(key, publish);

  const observer: UsageObserver = {
    report: (snapshot, quota) => {
      if (!plan) return;
      latest = sanitizeProviderUsage(
        {
          ...snapshot,
          codexQuota: quota === undefined ? latest?.codexQuota : (quota ?? undefined),
        },
        provider,
      );
      publish();
    },
    failure: (init: ThreadEventInit) => usageFailure(latest, init, plan && provider === Provider.ANTIGRAVITY),
  };

  ctx.state.usageObservers.set(key, observer);

  return observer;
}

/** Antigravity can reject a prompt before its separate account read sees the exhausted bucket. */
function antigravityQuotaFailure(reason: string) {
  const reset =
    /\bIndividual quota reached\.[^.]*\. Resets in (?:(\d{1,2})d\s*)?(?:(\d{1,2})h\s*)?(?:(\d{1,2})m\s*)?(?:(\d{1,2})s)?\.$/i.exec(
      reason,
    );

  if (!reset) return;
  const [, days, hours, minutes, seconds] = reset;
  const wait = Number(days ?? 0) * 86400 + Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);

  return wait > 0 ? `usage_limit:usage:${Math.ceil(Date.now() / 1000) + wait}` : undefined;
}

function usageFailure(
  snapshot: ProviderUsageSnapshot | undefined,
  init: ThreadEventInit,
  antigravity: boolean,
): ThreadEventInit {
  if (init.body?.case === "turnFinished") {
    const end = init.body.value;

    // Throughput and max-turn failures are also classified as usage limits, but do not identify a plan window.
    if (end.errorCode === "usage_limit" || end.errorCode === "usageLimitExceeded") {
      const code = usageLimitCode(snapshot, end.errorCode);
      const timed = antigravity && antigravityQuotaFailure(end.reason ?? "");
      end.errorCode = timed && !usageLimitFailure(code) ? timed : code;
    }
  }

  return init;
}
