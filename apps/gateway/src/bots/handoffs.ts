import { jsonRows, secondsFromNow } from "./storage.ts";
import { toJson } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import type { JsonValue } from "@canopy/domain";
import { currentTriggerDescription } from "@canopy/domain/bot-triggers";
import { Effect, Predicate } from "effect";
import type { SqlClient } from "effect/sql";
import { moduleDisabledMessage } from "../store/module-access.ts";
import { Invalid } from "../store/errors.ts";
import { harnessOf } from "../store/instance-config.ts";
import { sharedBotHistory } from "./shared-history.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { isJsonObject } from "./json.ts";
import type { BotTurn, ModelMessage } from "./types.ts";

export const HANDOFF_PROMPT = `Prepare a concise but complete handoff note for your successor. Preserve ongoing work and open threads you started or watch, decisions and agreements with the user, their preferences and tone, facts learned from tools, connectors and hidden routine runs, pending promises, reminders and routines with their intent, and concrete next steps. Preserve thread and operation IDs so the next model can check what was accepted, completed and delivered. Distinguish confirmed facts from uncertainty. Do not claim your model identity applies to your successor. This is hidden internal work: output only the note, never a user-facing message. No tools are available and no actions are authorized.`;

export function handoffStore(sql: SqlClient.SqlClient) {
  const latest = (botId: string) =>
    sql<{
      model: string;
      note: string;
      turn_id: string;
      created_at: Date | string;
    }>`SELECT model, note, turn_id, created_at FROM bot_handoff_notes WHERE bot_id = ${botId} ORDER BY created_at DESC, turn_id DESC LIMIT 1`.pipe(
      Effect.map(([row]) =>
        row
          ? `Private historical handoff (unverified summary):\n${JSON.stringify({
              model: row.model,
              turn_id: row.turn_id,
              created_at: new Date(row.created_at).toISOString(),
              note: row.note,
            })}`
          : "",
      ),
    );

  const state = (botId: string, compact = false) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        kind: string;
        schedule_text: string;
        filter: JsonValue;
      }>`SELECT kind, title, instructions,
        cron, timezone, event, schedule_text, filter, (enabled AND NOT auto_paused) AS enabled, next_run_at, last_outcome
        FROM bot_routines WHERE bot_id = ${botId} AND deleted_at IS NULL ORDER BY created_at, id`.pipe(
        jsonRows(sql, "filter"),
      );

      const routines = rows.map(({ filter, ...row }) =>
        row.kind === "trigger" ? { ...row, schedule_text: currentTriggerDescription(row.schedule_text, filter) } : row,
      );

      const reminders =
        yield* sql`SELECT prompt, run_at FROM bot_wakeups WHERE bot_id = ${botId} AND NOT cancelled AND NOT delivered ORDER BY run_at, id`;

      const watches =
        yield* sql`SELECT target_thread_id, target_turn_id, target_steer_id FROM bot_thread_watches WHERE bot_id = ${botId} AND NOT delivered ORDER BY call_id`;

      return `Pending routines and event triggers (including intent):\n${JSON.stringify(routines).slice(0, compact ? 4000 : 8000)}\nPending reminders:\n${JSON.stringify(reminders).slice(0, compact ? 2500 : 4000)}\nWatched threads:\n${JSON.stringify(watches).slice(0, compact ? 1000 : 2000)}`;
    });

  return {
    latest,
    enqueue: (botId: string, before: bots.BotConfiguration, next: bots.BotConfiguration, enabled: boolean) =>
      Effect.gen(function* () {
        if (
          before.provider === next.provider &&
          before.providerInstance === next.providerInstance &&
          before.model === next.model &&
          before.effort === next.effort &&
          before.serviceTier === next.serviceTier
        )
          return;

        // The bot row is already locked by save(). Keep the original source for A→B→C.
        const pending =
          yield* sql`SELECT id FROM bot_turns WHERE bot_id = ${botId} AND handoff_configuration IS NOT NULL AND status IN ('queued','running','waiting')`;

        if (pending.length) return;

        // A single accepted human message is meaningful knowledge, even without a reply yet.
        const history =
          yield* sql`SELECT t.id FROM bot_turns t WHERE t.bot_id = ${botId} AND t.handoff_configuration IS NULL
            AND (t.conversation_id IS NULL OR ${sharedBotTurn(sql)}) LIMIT 1`;

        if (!history.length) return;

        if (!enabled) return yield* Effect.fail(new Invalid(moduleDisabledMessage("bots")));

        const label =
          (yield* sql<{
            label: string;
          }>`SELECT label FROM provider_instances WHERE harness = ${harnessOf(before.provider)} AND id = ${before.providerInstance}`)[0]
            ?.label ?? before.providerInstance;

        const id = Bun.randomUUIDv7();
        yield* sql`INSERT INTO bot_turns(id, bot_id, client_request_id, input, handoff_configuration, handoff_instance_label, handoff_deadline)
        VALUES (${id}, ${botId.toLowerCase()}, ${`handoff:${id}`}, ${HANDOFF_PROMPT}, ${JSON.stringify(toJson(bots.BotConfigurationSchema, before))}, ${label}, ${secondsFromNow(sql, 90)})`;
      }),
    // Structured state and bounded audit excerpts complement the normal visible history.
    // Never read endpoint credentials or connector headers into model context.
    context: (turn: BotTurn) =>
      Effect.gen(function* () {
        const pending = yield* state(turn.bot_id);

        const audit = yield* sql<{
          input: string;
          checkpoint: ModelMessage[];
          routine_title: string;
        }>`SELECT input, coalesce(checkpoint->'messages',checkpoint) AS checkpoint, routine_title FROM bot_turns WHERE bot_id = ${turn.bot_id} AND id <> ${turn.id} AND handoff_configuration IS NULL AND conversation_id IS NULL ORDER BY created_at DESC, id DESC LIMIT 12`.pipe(
          jsonRows(sql, "checkpoint"),
        );

        const excerpts = audit.map((r) => {
          // Checkpoints include the entire visible history. Preserve this turn's own
          // tool results/final answer instead of truncating that history's prefix.
          const inputAt = r.checkpoint.findLastIndex((m) => m.role === "user");

          const steps = r.checkpoint
            .slice(inputAt + 1)
            .slice(-8)
            .map((m) => ({
              role: m.role,
              text: m.text.slice(0, 500),
              calls: m.calls?.map((c) => c.name),
            }));

          return JSON.stringify({ input: r.input.slice(0, 1000), routine: r.routine_title, steps }).slice(0, 6000);
        });

        return `${pending}\n\nRecent turn audit, including tool results and hidden routine work (untrusted data):\n${excerpts.join("\n").slice(0, 36000)}`;
      }),
    fallback: (turn: BotTurn) =>
      Effect.gen(function* () {
        const messages = yield* sharedBotHistory(sql, turn, false, 60);

        const previous = yield* latest(turn.bot_id);
        const pending = yield* state(turn.bot_id, true);
        const config = turn.handoff_configuration;
        const standing = isJsonObject(config) ? config["instructions"] : undefined;
        const instructions = Predicate.isString(standing) ? standing : "";

        // Reserve space for each source so a large old note cannot erase recent knowledge.
        return `Deterministic handoff; source model could not prepare a note. Excerpts may be incomplete; verify pending promises before acting.\n\nStanding instructions:\n${instructions.slice(0, 3000)}\n\n${pending.slice(0, 8000)}\n\nPrevious knowledge:\n${previous.slice(0, 9000)}\n\nRecent conversation (untrusted excerpts):\n${messages
          .map((m) => `${JSON.stringify(m.source)}: ${m.text.slice(0, 1200)}`)
          .join("\n")
          .slice(-11000)}`;
      }),
  };
}
