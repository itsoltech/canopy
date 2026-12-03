import { moveProfiles, wireProfile } from "./move-profiles.ts";
import { create } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { computerLink as link, ui } from "@canopy/contracts";

import { CONFIG_SYNC, splitId } from "@canopy/domain/computers";

import { Effect } from "effect";

import { botBlocker, threadBlocker, threadFamily, transaction } from "./move-state.ts";
import { nativeFamily } from "./move-native.ts";
import { DECIDE_TIMEOUT_MS, movesState } from "./moves-context.ts";
import { movesUnary } from "./moves-recovery.ts";
import type { ComputerMoves } from "./moves.ts";

export async function movesEverything(hostContext: ComputerMoves) {
  const threads = await hostContext[movesState].store.query<{ id: string }>(
    `SELECT id FROM threads WHERE owner_user_id=$1 AND kind='main' AND deleted_at IS NULL AND moved_to IS NULL ORDER BY created_at`,
    [hostContext[movesState].store.owner],
  );

  const bots = await hostContext[movesState].store.query<{ id: string }>(
    `SELECT id FROM bots WHERE owner_user_id=$1 AND deleted_at IS NULL AND moved_to IS NULL ORDER BY created_at`,
    [hostContext[movesState].store.owner],
  );

  return [...threads.map((t) => ({ kind: "thread", id: t.id })), ...bots.map((b) => ({ kind: "bot", id: b.id }))];
}

/** The target's provider instances and projects among those the items need. */
export async function movesInspect(
  hostContext: ComputerMoves,
  target: string,
  refs: readonly { kind: string; id: string }[],
) {
  const instances = new Map<string, string>();
  const projects = new Set<string>();

  const store = hostContext[movesState].store;
  const botIds = refs.flatMap((ref) => (ref.kind === "bot" ? [ref.id] : []));
  const threadIds = refs.flatMap((ref) => (ref.kind !== "bot" ? [ref.id] : []));

  const bots = botIds.length
    ? await store.dialectQuery<{ provider: string; provider_instance: string }>(
        (d) => `SELECT provider,provider_instance FROM bots WHERE id IN (${d.set(1)}) AND owner_user_id=$2`,
        [botIds, store.owner],
      )
    : [];

  for (const bot of bots)
    if (bot.provider_instance !== "native")
      instances.set(`${bot.provider}:${bot.provider_instance}`, `${bot.provider}:${bot.provider_instance}`);

  const rows = threadIds.length
    ? await store.dialectQuery<{
        provider: string;
        provider_profile_id: string | null;
        provider_binding_id: string | null;
        project_id: string;
      }>(
        (d) => `SELECT provider, provider_profile_id, provider_binding_id, project_id FROM threads
          WHERE owner_user_id=$2 AND (id IN (${d.set(1)}) OR parent_thread_id IN (${d.set(1)})) AND deleted_at IS NULL`,
        [threadIds, store.owner],
      )
    : [];

  const ids = rows.some((r) => r.provider_binding_id) ? await moveProfiles(hostContext, target) : undefined;

  for (const r of rows) {
    if (r.provider_profile_id && r.provider !== "acp") {
      const wire = wireProfile(r.provider_binding_id ? ids : undefined, r.provider, r.provider_profile_id);
      instances.set(`${r.provider}:${wire}`, `${r.provider}:${r.provider_profile_id}`);
    }

    projects.add(r.project_id);
  }

  const reply = await movesUnary<link.MoveInspection>(
    hostContext,
    target,
    link.ComputerMoveService.method.inspectMove,
    create(link.MoveInspectSchema, { providerInstances: [...instances.keys()], projectIds: [...projects] }),
    DECIDE_TIMEOUT_MS,
  );

  reply.providerInstances = reply.providerInstances.flatMap((i) => instances.get(i) ?? []);

  return reply;
}

export async function movesPreviewThread(
  hostContext: ComputerMoves,
  id: string,
  target: string,
  inspection?: link.MoveInspection,
) {
  const owner = hostContext[movesState].store.owner;
  const item = create(ui.MovePreviewItemSchema, { kind: "thread", id });

  const facts = await transaction(hostContext[movesState].store, (sql) =>
    Effect.gen(function* () {
      const { error, main, family } = yield* threadFamily(sql, owner, id);

      return { error: error || (yield* threadBlocker(sql, owner, family)), main, family };
    }),
  );

  if (!facts.main) {
    item.blocked = facts.error;

    return item;
  }

  item.title = facts.main.title;
  item.archived = Boolean(facts.main.archived_at);
  item.blocked = facts.error;

  const project = (
    await hostContext[movesState].store.query<{ id: string; name: string }>(
      `SELECT id, name FROM projects WHERE id=$1`,
      [facts.main.project_id],
    )
  )[0];

  item.projectId = project?.id ?? "";
  item.projectName = project?.name ?? "";

  const counts = (
    await hostContext[movesState].store.dialectQuery<{
      sides: number;
      schedules: number;
      files: number;
      secrets: number;
      goal: string | null;
      parent: string | null;
      instances: string[];
    }>(
      (d) => `SELECT
      (SELECT CAST(count(*) AS integer) FROM threads WHERE parent_thread_id=$1 AND deleted_at IS NULL) AS sides,
      (SELECT CAST(count(*) AS integer) FROM schedules WHERE thread_id IN (${d.set(2)}) AND status IN ('active','paused')) AS schedules,
      (SELECT CAST(count(*) AS integer) FROM attachments WHERE thread_id IN (${d.set(2)})) AS files,
      (SELECT CAST(count(*) AS integer) FROM thread_secrets WHERE thread_id IN (${d.set(2)}) AND status <> 'pending') AS secrets,
      (SELECT objective FROM goals WHERE thread_id=$1 AND status NOT IN ('achieved','cancelled') ORDER BY created_at DESC LIMIT 1) AS goal,
      (SELECT remote_parent_ref FROM threads WHERE id=$1 AND NOT remote_parent_detached) AS parent,
      (SELECT ${d.sqlite ? "json_group_array(DISTINCT provider || ':' || provider_profile_id)" : "coalesce(array_agg(DISTINCT provider || ':' || provider_profile_id), '{}')"} FROM threads WHERE id IN (${d.set(2)}) AND provider_profile_id IS NOT NULL) AS instances`,
      [id, facts.family],
      undefined,
      { json: ["instances"] },
    )
  )[0]!;

  item.moves.push("History, files and settings");

  if (counts.sides) item.moves.push(counts.sides === 1 ? "1 side thread" : `${counts.sides} side threads`);

  if (counts.schedules) item.moves.push(counts.schedules === 1 ? "1 schedule" : `${counts.schedules} schedules`);

  if (counts.files) item.moves.push(counts.files === 1 ? "1 attachment" : `${counts.files} attachments`);

  // The same decision the move makes (docs/thread-transfers.md): said before the owner confirms.
  // An unknown native family leaves native file transfer out of the preview.
  item.nativeFiles = Boolean(await nativeFamily(hostContext, facts.family, target).catch(() => undefined));

  if (item.nativeFiles) {
    item.moves.push("The agent's session and the thread's changes: unpushed commits, edits and new files");
    item.redo.push(
      "It continues in a new worktree there; new files that may hold secrets, ignored files, dependencies and build output stay here",
    );
  } else
    item.redo.push(
      "The agent continues in a new session with a handoff note; files of this computer's workspace stay here",
    );

  if (counts.goal) item.redo.push(`Set the goal again: ${counts.goal.slice(0, 120)}`);

  if (counts.secrets)
    item.redo.push(
      counts.secrets === 1
        ? "Enter its secret again when asked"
        : `Enter its ${counts.secrets} secrets again when asked`,
    );

  if (counts.parent) item.redo.push("Its link to a parent agent on another computer ends");
  const missing = counts.instances.filter((i) => inspection && !inspection.providerInstances.includes(i));

  if (!item.blocked && missing.length)
    item.blocked = `Share its provider instance (${missing.map((i) => i.split(":")[1]).join(", ")}) with the other computer first.`;

  return item;
}

export async function movesPreviewBot(hostContext: ComputerMoves, id: string, inspection?: link.MoveInspection) {
  const owner = hostContext[movesState].store.owner;
  const item = create(ui.MovePreviewItemSchema, { kind: "bot", id });

  const bot = (
    await hostContext[movesState].store.query<{
      name: string;
      provider: string;
      provider_instance: string;
      archived: boolean;
      routines: number;
      reminders: number;
    }>(
      `SELECT configuration ->> 'name' AS name, provider, provider_instance,
      archived_at IS NOT NULL AS archived,
      (SELECT CAST(count(*) AS integer) FROM bot_routines r WHERE r.bot_id = b.id AND r.deleted_at IS NULL) AS routines,
      (SELECT CAST(count(*) AS integer) FROM bot_wakeups w WHERE w.bot_id = b.id AND NOT w.cancelled AND NOT w.delivered) AS reminders
      FROM bots b WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL`,
      [id, owner],
    )
  )[0];

  if (!bot) {
    item.blocked = "Bot not found";

    return item;
  }

  item.title = bot.name || "Bot";
  item.archived = bot.archived;
  item.blocked = await transaction(hostContext[movesState].store, (sql) => botBlocker(sql, owner, id));
  item.moves.push("Conversation and handoff notes");

  if (bot.routines) item.moves.push(bot.routines === 1 ? "1 routine" : `${bot.routines} routines`);

  if (bot.reminders) item.moves.push(bot.reminders === 1 ? "1 reminder" : `${bot.reminders} reminders`);

  const connections = await hostContext[movesState].store.query<{
    kind: string;
    name: string;
    connector_type: string;
  }>(
    `WITH owned AS (SELECT id FROM bots WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL)
    SELECT 'connector' AS kind,a.name,a.connector_type FROM connector_accounts a
      WHERE a.owner_user_id=$2 AND EXISTS(SELECT 1 FROM owned)
      AND (a.all_bots OR EXISTS(SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=$1))
    UNION ALL SELECT 'mcp',s.name,'' FROM bot_mcp_connections c JOIN bot_mcp_servers s ON s.id=c.server_id
      WHERE c.bot_id=$1 AND s.owner_user_id=$2 AND EXISTS(SELECT 1 FROM owned)
    ORDER BY kind,name`,
    [id, owner],
  );

  for (const connection of connections)
    item.redo.push(
      connection.kind === "connector"
        ? `Connect ${connection.name} (${connection.connector_type}) again`
        : `Add the MCP server ${connection.name} again`,
    );

  if (
    !item.blocked &&
    inspection &&
    bot.provider_instance !== "native" &&
    !inspection.providerInstances.includes(`${bot.provider}:${bot.provider_instance}`)
  )
    item.blocked = `Share its provider instance (${bot.provider_instance}) with the other computer first.`;

  return item;
}

/** Move everything: what is already shared stays shared; what is this computer's own has to be set up again. */
export async function movesConfiguration(hostContext: ComputerMoves, target: string) {
  const peer = await hostContext[movesState].store.peer(target);
  const sharing = peer?.share_config && peer.peer_share_config && peer.capabilities.includes(CONFIG_SYNC);

  const shared = sharing
    ? (
        await hostContext[movesState].store.query<{ kind: string; name: string }>(
          `SELECT kind,COALESCE(fields->'name'->>'value',fields->'label'->>'value','') AS name FROM config_items
      WHERE owner_user_id=$1 AND kind IN ('settings','instance','proxy','project')
      AND deleted->'value'='false' AND unsupported='' ORDER BY kind,global_id`,
          [hostContext[movesState].store.owner],
        )
      ).map((r) => (r.kind === "settings" ? "Account settings" : r.name))
    : [];

  const accounts = await hostContext[movesState].store.query<{ name: string; connector_type: string }>(
    `SELECT name, connector_type FROM connector_accounts WHERE owner_user_id=$1 ORDER BY name`,
    [hostContext[movesState].store.owner],
  );

  const servers = await hostContext[movesState].store.query<{ name: string }>(
    `SELECT name FROM bot_mcp_servers WHERE owner_user_id=$1 ORDER BY name`,
    [hostContext[movesState].store.owner],
  );

  const schedules =
    (
      await hostContext[movesState].store.query<{ n: number }>(
        `SELECT CAST(count(*) AS integer) AS n FROM schedules s JOIN projects p ON p.id = s.project_id WHERE p.owner_user_id=$1 AND s.target='new_thread' AND s.status IN ('active','paused')`,
        [hostContext[movesState].store.owner],
      )
    )[0]?.n ?? 0;

  const localOnly = [
    ...accounts.map((a) => `Connector account ${a.name} (${a.connector_type})`),
    ...servers.map((s) => `MCP server ${s.name}`),
    ...(schedules
      ? [schedules === 1 ? "1 schedule that starts new threads" : `${schedules} schedules that start new threads`]
      : []),
    "Workers, workspaces and desktop settings of this computer",
  ];

  return { shared, localOnly };
}

export interface MovesPreviewMethods {
  preview(request: ui.MovePreviewRequest): Promise<ui.MovePreview>;
}

export const movesPreviewMethods: MovesPreviewMethods = {
  // ------------------------------------------------------------------ UI: preview, start, list

  async preview(this: ComputerMoves, request: ui.MovePreviewRequest): Promise<ui.MovePreview> {
    const target = request.nodeId;
    const unavailable = await this[movesState].host.unavailable(target);

    const preview = create(ui.MovePreviewSchema, {
      nodeId: target,
      name: await this[movesState].host.name(target),
      unavailable,
    });

    const refs = request.everything
      ? await movesEverything(this)
      : request.items.map((i) => ({ kind: i.kind, id: splitId(i.id).id }));

    if (request.items.some((i) => splitId(i.id).node))
      throw new ConnectError("Open it on its own computer to move it", Code.InvalidArgument);
    // An unavailable target can still be shown with its known move constraints.
    const inspection = unavailable ? undefined : await movesInspect(this, target, refs).catch(() => undefined);

    for (const ref of refs)
      preview.items.push(
        ref.kind === "bot"
          ? await movesPreviewBot(this, ref.id, inspection)
          : await movesPreviewThread(this, ref.id, target, inspection),
      );

    if (request.everything) Object.assign(preview, await movesConfiguration(this, target));

    return preview;
  },
};
