import { Schema } from "effect";
import { InvalidError } from "../../errors.ts";
import type { PoolTemplate } from "../driver.ts";
import { BoatError, type boatApi } from "./boat-api.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const optionalCount = Schema.optional(Schema.NullOr(count));
const windowUsage = Schema.NullOr(Schema.Struct({ remaining: count }));

const limits = Schema.Struct({
  ok: Schema.Literal(true),
  canStart: Schema.Boolean,
  checkoutRequired: Schema.optional(Schema.Boolean),
  billingStatus: Schema.NonEmptyString,
  accessTier: Schema.optional(Schema.String),
  sandboxPlanKey: Schema.optional(Schema.String),
  subscriptionStatus: Schema.optional(Schema.NullOr(Schema.String)),
  activeSandboxes: count,
  maxActiveSandboxes: count,
  giftLimit: Schema.optional(
    Schema.NullOr(Schema.Struct({ maxActiveSandboxes: optionalCount, maxTtlSeconds: optionalCount })),
  ),
  machineTypes: Schema.optional(Schema.Array(Schema.Struct({ type: Schema.String, available: Schema.Boolean }))),
  unlimited: Schema.optional(Schema.Boolean),
  nextStartDollars: Schema.optional(Schema.NullOr(Schema.Finite)),
  starts: Schema.optional(
    Schema.Struct({
      unlimited: Schema.optional(Schema.Boolean),
      minute: Schema.optional(windowUsage),
      hour: Schema.optional(windowUsage),
      day: Schema.optional(windowUsage),
    }),
  ),
  trialComputeCapSeconds: optionalCount,
  trialComputeUsedSeconds: optionalCount,
  creditUsedSeconds: Schema.optional(count),
  subscriptionRemainingSeconds: Schema.optional(count),
  planIncluded: Schema.optional(Schema.NullOr(Schema.Struct({ vmHoursRemaining: Schema.Finite }))),
});

type Limits = typeof limits.Type;

// Boat meters the included time in seconds of a default machine, regardless of the pool's price estimate.
const multipliers = new Map([
  ["small", 0.5],
  ["default", 1],
  ["large", 2],
  ["xlarge", 5.556],
]);

function checkStarts(account: Limits, starts: number) {
  const { nextStartDollars, unlimited, starts: windows } = account;

  if (nextStartDollars !== undefined && nextStartDollars !== 0)
    throw new InvalidError(
      "The next Boat start costs extra or is unavailable. Wait for the start limits to reset or check Boat billing.",
    );

  if (unlimited || windows?.unlimited) return;

  if (!windows?.minute || !windows.hour || !windows.day)
    throw new InvalidError("Boat didn’t confirm the remaining starts. Check your plan in Boat billing and retry.");

  if (Math.min(windows.minute.remaining, windows.hour.remaining, windows.day.remaining) < starts)
    throw new InvalidError("Boat has too few included starts left. Wait for the start limits to reset and retry.");
}

function checkRuntime(account: Limits, template: PoolTemplate, seconds: number) {
  const multiplier = multipliers.get(template.size);

  if (!multiplier || !account.machineTypes?.some((machine) => machine.type === template.size && machine.available))
    throw new InvalidError("Boat didn’t confirm this machine size. Choose a size available on your plan.");

  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 2_592_000)
    throw new InvalidError("Boat needs a valid auto-stop time. Set a runtime of up to 30 days.");

  if (seconds > (account.giftLimit?.maxTtlSeconds ?? Infinity))
    throw new InvalidError("The runtime exceeds this Boat account’s auto-stop limit. Choose a shorter runtime.");

  // Preparation and the first fork share one runtime. A trial can also report the future paid plan.
  const required = seconds * multiplier;

  const trial =
    account.trialComputeCapSeconds != null ||
    account.sandboxPlanKey === "trial" ||
    account.accessTier === "trial" ||
    account.subscriptionStatus === "trialing" ||
    account.billingStatus === "trial" ||
    account.billingStatus === "trialing";

  if (trial) {
    if (template.size !== "small" && template.size !== "default")
      throw new InvalidError("The Boat trial limits machine sizes. Choose small or default.");

    if (seconds > 7200)
      throw new InvalidError("The Boat trial limits runtime to two hours. Set a runtime of 120 minutes or less.");

    const used = account.trialComputeUsedSeconds ?? account.creditUsedSeconds;

    if (
      account.trialComputeCapSeconds == null ||
      used === undefined ||
      account.trialComputeCapSeconds - used < required
    )
      throw new InvalidError("Boat couldn’t confirm enough trial time. Check Boat billing or shorten the runtime.");

    return;
  }

  if (account.unlimited) return;
  const hours = account.planIncluded?.vmHoursRemaining;
  const remaining = account.subscriptionRemainingSeconds;

  if (
    (hours === undefined && remaining === undefined) ||
    (hours !== undefined && hours * 3600 < required) ||
    (remaining !== undefined && remaining < required)
  )
    throw new InvalidError("Boat couldn’t confirm enough included VM time. Check Boat billing or shorten the runtime.");
}

export async function checkBoatLimits(
  request: ReturnType<typeof boatApi>,
  template: PoolTemplate,
  starts: number,
  seconds = template.ttlMinutes * 60,
): Promise<string> {
  const account = await request("limits", limits).catch((error) => {
    if (error instanceof BoatError) {
      if (error.status === 401) throw new InvalidError("Boat rejected the API key. Enter a valid Boat API key.");

      if (error.status === 403)
        throw new InvalidError("Boat denied access to account limits. Give the API key the account.read permission.");

      if (error.status === 402)
        throw new InvalidError("Boat needs a billing update. Check your account in Boat billing.");

      if (error.status === 429) throw new InvalidError("Boat received too many requests. Wait a moment and retry.");
    }

    throw new InvalidError(
      "Canopy couldn’t read the account limits. Check the gateway’s connection to Boat and retry.",
    );
  });

  if (!account.canStart || account.checkoutRequired)
    throw new InvalidError("Boat isn’t allowing new starts. Check your plan and account status in Boat billing.");

  // The preparation machine stops before the fork, so even two starts only need one concurrent slot.
  if (
    account.activeSandboxes >= Math.min(account.maxActiveSandboxes, account.giftLimit?.maxActiveSandboxes ?? Infinity)
  )
    throw new InvalidError("Boat has reached the running machine limit. Stop a machine or wait and retry.");

  checkStarts(account, starts);
  checkRuntime(account, template, seconds);

  return "Your Boat plan has enough starts and VM time right now. This check created no machine. Boat may charge for extra starts outside the estimate.";
}
