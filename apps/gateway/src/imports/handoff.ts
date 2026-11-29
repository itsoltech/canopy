import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { agentCliName } from "@canopy/domain/import-look";
import { Effect } from "effect";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState, InvalidError } from "../core/core-context.ts";
import { createThreadWithHandoff } from "../core/create-thread.ts";
import { coreInstances } from "../core/core-providers.ts";
import { providerOf } from "../store/instance-config.ts";
import type { ThreadRow } from "../store/rows.ts";
import type { CliImports } from "./index.ts";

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
          FROM turns u WHERE u.thread_id = ${threadId}::uuid ORDER BY u.ordinal`,
      sql<{ path: string }>`
        SELECT DISTINCT c->>'path' AS path FROM thread_items i, jsonb_array_elements(i.content->'fileChange'->'changes') c
         WHERE i.thread_id = ${threadId}::uuid AND i.type = 'file_change' LIMIT 60`,
      sql<{ cwd: string }>`SELECT i.cwd FROM thread_imports ti JOIN import_items i ON i.id=ti.item_id
        WHERE ti.thread_id=${threadId}::uuid AND ti.owner_user_id=${thread.owner_user_id}::uuid`,
    ]),
  );

  const note = importHandoffNote(
    { title: thread.title, agentCli: thread.imported.agent_cli, cwd: source[0]?.cwd ?? "" },
    turns,
    files.map((f) => f.path),
  );

  return create(ui.GetThreadResponseSchema, {
    thread: await createContinuation(imports, thread, thread.imported.agent_cli, note),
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

function createContinuation(imports: CliImports, thread: ThreadRow, agentCli: string, note: string) {
  const provider = providerOf(thread.provider);

  const start = (profileId: string) =>
    createThreadWithHandoff(
      imports.core,
      create(ui.CreateThreadRequestSchema, {
        projectId: thread.project_id,
        workspaceId: thread.workspace_id ?? "",
        workspaceMode: ui.WorkspaceMode.CHECKOUT,
        provider,
        providerProfileId: profileId,
        ...(thread.project_kind !== "scratch" && thread.cwd && { cwd: thread.cwd }),
        title: `${thread.title} (continued)`.slice(0, 200),
      }),
      note,
    );

  if (provider !== Provider.ACP || thread.provider_profile_id) return start(thread.provider_profile_id ?? "");

  return imports.core[coreState].actions.transaction(async () => {
    // Instance and worker assignment changes lock the instance row. Keep its identity stable through creation.
    await imports.sql(
      (sql) => sql`SELECT id FROM provider_instances WHERE harness='acp' AND created_by=${thread.owner_user_id}::uuid
      ORDER BY id FOR SHARE`,
    );
    const workers = await coreInstances(imports.core, (s) => s.workerInstances(thread.owner_user_id));

    const matching = (workers.get(thread.worker_id ?? "") ?? []).filter(
      (p) => p.harness === Provider.ACP && p.agentId === agentCli && p.enabled && p.available,
    );

    if (matching.length !== 1)
      throw new InvalidError(
        `Enable one available ${agentCliName(agentCli)} instance on this worker to continue the conversation.`,
      );

    return start(matching[0]!.id);
  });
}
