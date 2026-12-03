import { runDatabase } from "../database-runner.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { harnessOf } from "@canopy/domain/harnesses";
import type { bots, ui } from "@canopy/contracts";
import { botHistoryResetStore } from "../bots/store-history-reset.ts";
import { summarizeHistory } from "../bots/summarize-history.ts";
import { botConfiguration } from "../bots/store.ts";
import { accountGeneration } from "../usage/generation.ts";
import { coreState, UnavailableError } from "./core-context.ts";
import { coreWorkers } from "./core-providers.ts";
import type { GatewayCore } from "./core.ts";
import type { WorkerConnection } from "../worker-link/index.ts";

interface SummaryRequest {
  botId: string;
  conversationId: string;
  requestId: string;
}

async function generationTarget(core: GatewayCore, config: bots.BotConfiguration) {
  const workers = await coreWorkers(core);

  for (const worker of workers) {
    if (config.workerId && worker.id !== config.workerId) continue;
    const connection = core.link.connections.get(worker.id);

    if (
      connection?.isOpen &&
      connection.hello.capabilities.includes("generate_text") &&
      worker.appliedVersion === worker.configVersion &&
      worker.providerInstances.some(
        (i) => i.id === config.providerInstance && i.harness === config.provider && i.enabled && i.available,
      )
    )
      return { worker, connection };
  }

  throw new UnavailableError("Connect a worker with this bot’s model to summarize the conversation.");
}

interface SummaryJob {
  botId: string;
  resetId: string;
  config: bots.BotConfiguration;
  worker: ui.Worker;
  connection: WorkerConnection;
  signal: AbortSignal;
}

async function generate(core: GatewayCore, job: SummaryJob, prompt: string) {
  const { runtime, userId, relocation } = core[coreState].options;
  const { connection, worker, config, signal } = job;
  const id = Bun.randomUUIDv7();

  // Check placement again under the lease. A settings edit or revoked worker cannot redirect private history.
  const sent = await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* botHistoryResetStore(sql).renew(userId, job.resetId);

          const allowed = yield* sql`SELECT 1 FROM bots b JOIN workers w ON w.id=${worker.id}
            JOIN worker_configs c ON c.worker_id=w.id
            WHERE b.id=${job.botId} AND b.owner_user_id=${userId}
              AND b.provider=${harnessOf(config.provider)} AND b.provider_instance=${config.providerInstance}
              AND b.configuration->>'model'=${config.model}
              AND coalesce(b.configuration->>'workerId','')=${config.workerId}
              AND (w.owner_user_id=b.owner_user_id OR w.owner_user_id IS NULL)
              AND w.archived_at IS NULL AND w.revoked_at IS NULL
              AND c.version=${worker.configVersion} AND c.applied_version=c.version AND c.applied_ok`;

          if (
            !allowed.length ||
            relocation?.draining ||
            core.updates.draining ||
            signal.aborted ||
            !connection.isOpen ||
            core.link.connections.get(worker.id) !== connection
          )
            return undefined;

          return {
            ack: connection
              .sendCommand(
                {
                  case: "generateText",
                  value: {
                    provider: config.provider,
                    profileId: config.providerInstance,
                    model: config.model,
                    effort: config.effort,
                    prompt,
                  },
                },
                32_000,
                id,
                undefined,
                undefined,
                signal,
              )
              // A missing acknowledgement becomes a generation failure after the transaction.
              .catch(() => undefined),
          };
        }),
      ),
    ),
  );

  if (!sent) throw new UnavailableError("The bot or its worker changed. Try summarizing again.");

  const cancel = () => {
    if (connection.hello.capabilities.includes("cancel_text_generation_v1"))
      // Cancellation is best effort on the original worker link.
      void connection.sendCommand({ case: "cancelTextGeneration", value: { commandId: id } }).catch(() => {});
  };

  signal.addEventListener("abort", cancel, { once: true });

  try {
    if (signal.aborted) cancel();
    const result = await sent.ack;

    signal.throwIfAborted();

    if (result) await accountGeneration(runtime, userId, config.provider, config.model, result, worker);

    if (!result?.ok) throw new UnavailableError("The model could not finish the conversation summary. Try again.");

    return result.generatedText;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/** All destructive work is in the final store transaction. Worker requests are transient and cannot replay. */
export function summarizeBotConversation(core: GatewayCore, request: SummaryRequest, caller: AbortSignal) {
  return core.bots.runSummary(async (shutdown) => {
    const signal = AbortSignal.any([caller, shutdown, core[coreState].moduleStreams.bots.signal]);

    try {
      return await summarize(core, request, signal);
    } catch (error) {
      if (signal.aborted) throw new ConnectError("Conversation summary cancelled.", Code.Canceled);
      throw error;
    }
  });
}

async function summarize(core: GatewayCore, request: SummaryRequest, signal: AbortSignal) {
  const { runtime, userId } = core[coreState].options;
  signal.throwIfAborted();

  const { botId, requestId, conversationId } = request;

  const reset = await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) => botHistoryResetStore(sql).begin(userId, botId, requestId, conversationId)),
  );

  if (reset.completed) return reset.summary;
  const { resetId } = reset;

  async function* pages() {
    let after = "";

    do {
      signal.throwIfAborted();

      const page = await runDatabase(
        runtime,
        SqlClient.SqlClient.use((sql) => botHistoryResetStore(sql).page(userId, resetId, after)),
      );

      yield page.entries;
      after = page.next;
    } while (after);
  }

  try {
    const config = botConfiguration(await core.bots.run((s) => s.owned(userId, botId)));
    const target = await generationTarget(core, config);
    const job = { ...target, config, botId, resetId, signal };
    const summary = await summarizeHistory(pages(), (prompt) => generate(core, job, prompt));
    signal.throwIfAborted();

    return await runDatabase(
      runtime,
      SqlClient.SqlClient.use((sql) => botHistoryResetStore(sql).commit(userId, resetId, summary)),
      { signal },
    );
  } catch (error) {
    await runDatabase(
      runtime,
      SqlClient.SqlClient.use((sql) => botHistoryResetStore(sql).abort(userId, resetId)),
    );
    throw error;
  }
}
