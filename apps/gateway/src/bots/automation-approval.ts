import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { create } from "@bufbuild/protobuf";
import { AgentTool, bots } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { initialDeviceRevision, toolEnabled } from "../store/device-sharing.ts";
import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { directOwner, directReceiptArgs } from "./desktop-approval.ts";
import type { BotTurn, StoredCall } from "./types.ts";

export type AutomationKind = "browser" | "device";

export function automationKind(name: string) {
  if (name === "use_browser") return "browser";

  if (name === "use_device") return "device";

  return undefined;
}

export function automationNotice(kind: AutomationKind) {
  return kind === "browser"
    ? "Until this reply ends, the bot can open sites, read pages and submit forms in a separate browser on this computer."
    : "Until this reply ends, the bot can see the screen and control apps on this device, including signed-in accounts.";
}

function scopeKey(revision: string, platform: string, device: string) {
  if (!device) return revision;

  return createHash("sha256")
    .update(JSON.stringify([revision, platform, device]))
    .digest("hex");
}

/** A linked computer checks the revision on its own gateway at dispatch and on return. */
export function currentAutomationGrant(
  sql: SqlClient.SqlClient,
  owner: string,
  kind: AutomationKind,
  worker: string,
  revision: string,
) {
  return Effect.gen(function* () {
    if (splitId(worker).node) return;
    const browser = kind === "browser";
    const tool = browser ? AgentTool.BROWSER : AgentTool.DEVICE;
    const field = browser ? "browserGrantRevision" : "deviceGrantRevision";

    const [active] = yield* sql`SELECT 1 FROM workers WHERE id=${worker} AND owner_user_id=${owner}
      AND archived_at IS NULL AND revoked_at IS NULL AND ${toolEnabled(sql, sql`capabilities`, String(tool))}
      AND coalesce(capabilities->>${field},${browser ? "initial" : initialDeviceRevision})=${revision}`;

    if (!active) return yield* Effect.fail(new Invalid("Automation access changed. Request access again."));
  });
}

interface Decision {
  id: string;
  status: string;
  revision: string;
  computer: string;
  label: string;
  active: boolean;
}

// Scope on the actual stored call, never on a session, label or approval id supplied by the model.
export function automationCard(
  sql: SqlClient.SqlClient,
  botId: string,
  turnId: string,
  kind: AutomationKind,
  worker: string,
  platform: string,
  device: string,
) {
  return sql<Decision>`SELECT a.id,a.status,
    a.rule_options->0->>'automationRevision' AS revision,
    a.rule_options->0->>'automationComputer' AS computer,
    a.rule_options->0->>'automationDevice' AS label,
    (a.answered_at IS NOT NULL AND a.allowed_by_rule IS NULL OR EXISTS (
      SELECT 1 FROM bot_approval_rules r WHERE CAST(r.id AS TEXT)=a.allowed_by_rule->>'id'
        AND r.bot_id=b.id AND r.owner_user_id=b.owner_user_id AND r.revoked_at IS NULL
        AND r.kind=${kind} AND r.target_id=${worker} AND r.tool_name=a.rule_options->0->>'toolName'
    )) AS active
    FROM bot_approvals a JOIN bot_tool_calls c ON c.turn_id=a.turn_id AND c.id=a.id
    JOIN bots b ON b.id=a.bot_id AND b.archived_at IS NULL AND b.deleted_at IS NULL AND b.moved_to IS NULL
    WHERE a.turn_id=${turnId} AND a.bot_id=${botId} AND a.kind='approval'
    AND c.tool->>'source'='platform' AND c.tool->>'name'=${"use_" + kind}
    AND c.arguments->>'worker_id'=${worker} AND coalesce(c.arguments->>'platform','')=${platform}
    AND coalesce(c.arguments->>'device_id','')=${device}
    AND a.rule_options->0->>'kind'=${kind} AND a.rule_options->0->>'targetId'=${worker}
    ORDER BY a.created_at,a.id LIMIT 1`.pipe(Effect.map((rows) => rows[0]));
}

function scope(call: StoredCall) {
  const args = call.arguments;

  const worker = args["worker_id"],
    platform = args["platform"] ?? "",
    device = args["device_id"] ?? "";

  if (!Predicate.isString(worker) || !Predicate.isString(platform) || !Predicate.isString(device)) return;

  return { worker, platform, device };
}

export function automationOption(
  sql: SqlClient.SqlClient,
  owner: string,
  botId: string,
  call: StoredCall,
  kind: AutomationKind,
) {
  return Effect.gen(function* () {
    const target = scope(call);

    const computer = call.arguments["computer"],
      label = call.arguments["device_label"],
      revision = call.arguments["grant_revision"];

    if (
      !target ||
      !Predicate.isString(computer) ||
      !computer ||
      !Predicate.isString(label) ||
      !Predicate.isString(revision) ||
      !revision
    )
      return yield* Effect.fail(new Invalid("Select an available automation target."));
    const { worker, platform, device } = target;
    const user = yield* directOwner(sql, botId, call.turn_id, kind === "browser");

    if (owner !== user || (yield* automationCard(sql, botId, call.turn_id, kind, worker, platform, device)))
      return yield* Effect.fail(new Invalid("This target already has a request for this reply."));

    const [saved] = yield* sql`SELECT 1 FROM bot_tool_calls WHERE id=${call.id} AND turn_id=${call.turn_id}
      AND tool->>'source'='platform' AND tool->>'name'=${"use_" + kind}
      AND arguments->>'worker_id'=${worker} AND coalesce(arguments->>'platform','')=${platform}
      AND coalesce(arguments->>'device_id','')=${device}`;

    if (!saved) return yield* Effect.fail(new Invalid("The selected target changed."));
    yield* currentAutomationGrant(sql, user, kind, worker, revision);

    return create(bots.BotApprovalRuleSchema, {
      id: Bun.randomUUIDv7(),
      kind,
      targetId: worker,
      toolName: scopeKey(revision, platform, device),
      label: kind === "browser" ? `using a separate browser on ${computer}` : `using ${label} on ${computer}`,
      automationComputer: computer,
      automationDevice: label,
      automationRevision: revision,
    });
  });
}

export function requireBotAutomation(
  sql: SqlClient.SqlClient,
  owner: string | undefined,
  botId: string,
  turnId: string,
  kind: AutomationKind,
  worker: string,
  platform: string,
  device: string,
) {
  return Effect.gen(function* () {
    const user = yield* directOwner(sql, botId, turnId, kind === "browser");
    const card = yield* automationCard(sql, botId, turnId, kind, worker, platform, device);

    if (
      (owner !== undefined && owner !== user) ||
      !card?.active ||
      card.status !== "approved" ||
      !card.revision ||
      !card.computer
    )
      return yield* Effect.fail(new Invalid("This action needs approval for this bot and target. Do not retry."));
    yield* currentAutomationGrant(sql, user, kind, worker, card.revision);

    return {
      revision: card.revision,
      session: kind + "-" + card.id,
      computer: card.computer,
      label: kind === "browser" ? "Browser" : card.label,
    };
  });
}

export function checkBotAutomation(
  sql: SqlClient.SqlClient,
  turn: BotTurn,
  call: StoredCall,
  saved: StoredCall,
  kind: AutomationKind,
) {
  return Effect.gen(function* () {
    const target = scope(saved);

    if (!target || !isDeepStrictEqual(saved.arguments, directReceiptArgs(turn.id, saved.call_key, call.arguments)))
      return yield* Effect.fail(new Invalid("The automation request changed."));
    const { worker, platform, device } = target;

    return yield* requireBotAutomation(sql, undefined, turn.bot_id, turn.id, kind, worker, platform, device);
  });
}
