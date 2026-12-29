import type { ui } from "@canopy/contracts";
import { harnessOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { InteractionAnswerer } from "./interactions-store.ts";
import type { InteractionRow } from "./rows.ts";
import { isBrowserHandoff } from "./browser-handoff.ts";

export interface AnswerModel {
  provider: string;
  profile: string;
  model: string;
  effort: string;
  tier: string;
}

/** Snapshot before the durable answer leaves the thread lock. Unstarted queued messages may
 * have different models, and a previous answer may itself have run as an agent_bus turn. */
export function answerModels(
  sql: SqlClient.SqlClient,
  question: InteractionRow,
  by: InteractionAnswerer,
  answer: ui.AnswerInteractionRequest,
) {
  return Effect.gen(function* () {
    if (
      !question.question_call_id ||
      question.question_wait !== false ||
      !("userId" in by) ||
      by.bot ||
      answer.cancelled ||
      isBrowserHandoff(question)
    )
      return;

    const choices: AnswerModel[] = [];
    const selected = answer.answerSelection;
    const provider = selected && harnessOf(selected.provider);

    if (
      selected &&
      provider &&
      selected.providerProfileId.length <= 200 &&
      selected.model.length <= 200 &&
      selected.effort.length <= 40 &&
      selected.serviceTier.length <= 100
    ) {
      choices.push({
        provider,
        profile: selected.providerProfileId || "native",
        model: selected.model,
        effort: selected.effort,
        tier: selected.serviceTier,
      });
    }

    const [previous] = yield* sql<AnswerModel>`
      SELECT provider,coalesce(nullif(provider_profile_id,''),'native') AS profile,
             model,effort,service_tier AS tier FROM turns
      WHERE thread_id=${question.thread_id} AND started_at IS NOT NULL AND rewind_id IS NULL
        AND withdrawn IS NULL AND trigger <> 'import' AND input->>'shellCommand' IS NULL
        AND provider IS NOT NULL
      ORDER BY ordinal DESC LIMIT 1`;

    if (previous) choices.push(previous);

    return choices;
  });
}
