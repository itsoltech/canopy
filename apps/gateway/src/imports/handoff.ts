import { rowLock, isSqlite } from "../store/storage-sql.ts";
import { creationEpoch } from "./sql.ts";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { agentCliName } from "@canopy/domain/import-look";
import { Effect } from "effect";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { createThreadWithHandoff } from "../core/create-thread.ts";
import { coreInstances } from "../core/core-providers.ts";
import { coreProfileModels } from "../core/core-models.ts";
import { modelProblem } from "../store/models.ts";
import { providerOf } from "../store/instance-config.ts";
import type { ThreadRow } from "../store/rows.ts";
import type { CliImports } from "./index.ts";
import { t3InstanceId } from "./t3-settings.ts";

/**
 * Seeded continue (docs/import.md, "Kontynuacja"): a new thread in the imported thread's place whose agent starts
 * with a note built from the imported history, the way a moved thread does (settings.handoff becomes part of the new
 * session's instructions). No model is called to write it.
 */

const BUDGET = 24_000;
const PER_MESSAGE = 2_000;

interface TurnRow {
  readonly ordinal: number;
  readonly prompt: string | null;
  readonly answer: string | null;
}

export async function continueImportedThread(imports: CliImports, threadId: string): Promise<ui.GetThreadResponse> {
  const core = imports.core;
  const thread = await coreRun(core, (s) => s.thread(threadId));

  if (thread.owner_user_id !== core[coreState].options.userId || !thread.imported || thread.deleted_at)
    throw new InvalidError("Imported thread not found");

  const [turns, files, source] = await imports.sql((sql) =>
    Effect.all([
      sql<TurnRow>`
        SELECT u.ordinal, u.input->>'text' AS prompt,
               (SELECT m.content->'agentMessage'->>'text' FROM thread_items m
                 WHERE m.thread_id = u.thread_id AND m.turn_id = u.id AND m.type = 'agent_message' AND m.parent_item_id IS NULL
                 ORDER BY m.last_seq DESC LIMIT 1) AS answer
          FROM turns u WHERE u.thread_id = ${threadId} ORDER BY u.ordinal`,
      sql<{ path: string }>`
        SELECT DISTINCT ${isSqlite(sql) ? sql`c.value` : sql`c`}->>'path' AS path FROM thread_items i,
        ${isSqlite(sql) ? sql`json_each(i.content,'$.fileChange.changes')` : sql`jsonb_array_elements(i.content->'fileChange'->'changes')`} c
         WHERE i.thread_id = ${threadId} AND i.type = 'file_change' LIMIT 60`,
      sql<{
        cwd: string;
        root_id: string;
        source_instance: string | null;
      }>`SELECT i.cwd,i.root_id,i.target->>'sourceInstance' AS source_instance FROM thread_imports ti JOIN import_items i ON i.id=ti.item_id
        WHERE ti.thread_id=${threadId} AND ti.owner_user_id=${thread.owner_user_id}`,
    ]),
  );

  const note = importHandoffNote(
    { title: thread.title, agentCli: thread.imported.agent_cli, cwd: source[0]?.cwd ?? "" },
    turns,
    files.map((f) => f.path),
  );

  return create(ui.GetThreadResponseSchema, {
    thread: await createContinuation(imports, thread, thread.imported, note, source[0]),
  });
}

export function importHandoffNote(
  source: { title: string; agentCli: string; cwd: string },
  turns: readonly TurnRow[],
  files: readonly string[],
): string {
  const cli = agentCliName(source.agentCli);
  const lines: string[] = [];
  let size = 0;
  let left = 0;

  for (const turn of [...turns].reverse()) {
    const cut = (text: string | null) => {
      const value = (text ?? "").trim();

      return value.length > PER_MESSAGE ? `${value.slice(0, PER_MESSAGE)}…` : value;
    };

    const block = [`User: ${cut(turn.prompt)}`, ...(turn.answer ? [`Assistant: ${cut(turn.answer)}`] : [])].join("\n");

    if (size + block.length > BUDGET) {
      left += 1;
      continue;
    }

    lines.unshift(block);
    size += block.length;
  }

  return [
    `Handoff: this thread continues earlier work imported from ${cli} ("${source.title}", ${turns.length} turns${source.cwd ? `, in ${source.cwd}` : ""}).`,
    "That session is not resumed here; this is an excerpt of its messages, not the full history.",
    ...(left > 0 ? [`(${left} earlier turns are left out.)`] : []),
    ...lines,
    ...(files.length > 0 ? [`Files it changed: ${files.join(", ")}`] : []),
    "Check the files before relying on earlier output. Continue naturally; mention the import only if the user asks.",
  ].join("\n\n");
}

async function createContinuation(
  imports: CliImports,
  thread: ThreadRow,
  receipt: NonNullable<ThreadRow["imported"]>,
  note: string,
  source?: { root_id: string; source_instance: string | null },
) {
  const provider = providerOf(thread.provider);
  const agentCli = receipt.source_agent || receipt.agent_cli;
  const t3Source = receipt.agent_cli === "t3" && !!receipt.source_agent;
  const chooses = t3Source || (provider === Provider.ACP && !thread.provider_profile_id);
  const choose = () => continuationInstance(imports, thread, agentCli, t3Source ? source : undefined);
  // Worktree discovery asks the worker, so the thread is prepared outside a transaction.
  const profileId = chooses ? await choose() : (thread.provider_profile_id ?? "");
  let model = receipt.source_agent ? thread.settings.model || "" : "";

  if (model) {
    const { models } = await coreProfileModels(imports.core, {
      workspaceId: thread.workspace_id ?? "",
      provider,
      profileId,
    });

    if (modelProblem(models, provider, profileId, model, "")) model = "";
  }

  // The commit chooses again with the instance rows locked. A thread is written only if the same instance is still
  // enabled and available.
  const confirm = async () => {
    if ((await choose()) !== profileId)
      throw new InvalidError("Instances on this worker changed. Continue the conversation again.");
  };

  return createThreadWithHandoff(
    imports.core,
    create(ui.CreateThreadRequestSchema, {
      projectId: thread.project_id,
      workspaceId: thread.workspace_id ?? "",
      workspaceMode: thread.worktree_id ? ui.WorkspaceMode.EXISTING_WORKTREE : ui.WorkspaceMode.CHECKOUT,
      worktreeId: thread.worktree_id ?? "",
      provider,
      providerProfileId: profileId,
      model,
      ...(thread.project_kind !== "scratch" && thread.cwd && { cwd: thread.cwd }),
      title: `${thread.title} (continued)`.slice(0, 200),
    }),
    note,
    chooses ? confirm : undefined,
  );
}

/**
 * The instance a continuation runs on: the imported T3 account, the worker's native instance, or its one instance of
 * the source CLI. Inside a transaction the instance rows stay locked until the thread is written.
 */
async function continuationInstance(
  imports: CliImports,
  thread: ThreadRow,
  agentCli: string,
  source?: { root_id: string; source_instance: string | null },
) {
  const provider = providerOf(thread.provider);

  // Instance and worker assignment changes lock the instance row.
  await imports.sql(
    (
      sql,
    ) => sql`SELECT id FROM provider_instances WHERE harness=${thread.provider} AND created_by=${thread.owner_user_id}
      ORDER BY id ${rowLock(sql, sql`FOR SHARE`)}`,
  );
  const workers = await coreInstances(imports.core, (s) => s.workerInstances(thread.owner_user_id));

  const matching = (workers.get(thread.worker_id ?? "") ?? []).filter(
    (p) => p.harness === provider && (provider !== Provider.ACP || p.agentId === agentCli) && p.enabled && p.available,
  );

  if (source?.source_instance && thread.worker_id) {
    const { source_instance: instance, root_id: root } = source;
    const profile = t3InstanceId(thread.worker_id, root, instance);

    const applied = await imports.sql(
      (sql) => sql<{ original: boolean }>`SELECT EXISTS (
          SELECT 1 FROM provider_instances p WHERE p.harness=${thread.provider} AND p.id=${profile}
            AND p.created_by=l.owner_user_id AND (${creationEpoch(sql)})=l.target->>'createdAt'
        ) AS original FROM import_library_items l WHERE
        owner_user_id=${thread.owner_user_id} AND worker_id=${thread.worker_id} AND root_id=${root}
        AND agent_cli='t3' AND kind='setting' AND status='done' AND target->>'harness'=${thread.provider}
        AND target->>'sourceInstance'=${instance} AND target->>'instanceId'=${profile} LIMIT 1`,
    );

    if (applied.length) {
      if (applied[0]?.original && matching.some((p) => p.id === profile)) return profile;
      throw new InvalidError("Enable the imported provider account on this worker to continue the conversation.");
    }
  }

  if (provider !== Provider.ACP && matching.some((p) => p.id === "native")) return "native";

  if (matching.length !== 1)
    throw new InvalidError(
      `Enable one available ${agentCliName(agentCli)} instance on this worker to continue the conversation.`,
    );

  return matching[0]!.id;
}
