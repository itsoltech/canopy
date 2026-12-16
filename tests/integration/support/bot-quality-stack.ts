import { expect } from "bun:test";
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { PermissionMode, Provider, ProviderProfileKind } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { journalHello, openGatewayLink } from "@canopy/worker/gateway-link";
import { Journal } from "@canopy/worker/journal";
import { serveLink, WorkerHost } from "@canopy/worker/runtime";
import { ManagedRuntime } from "effect";
import { workerCapabilities } from "../../../apps/worker/src/capabilities.ts";
import { eventually } from "./gateway.ts";
import { openScriptedSqliteTestGateway } from "./gateway-sqlite.ts";
import { liveProxyReady, useLiveProxy } from "./live.ts";
import { qualityRecipient } from "./quality-recipient.ts";

const temp = tempDirs();

export type Actor = "bot" | "thread";

export const effort = "low";
export const model = process.env["CANOPY_LIVE_CODEX_MODEL"] || "gpt-6.1-sol";
const provider = Provider.CODEX;
const profile = "cliproxyapi";

export async function qualityStack(url: string, key: string, replacementProfile = false) {
  const root = temp("canopy-bot-quality-");
  const file = join(root, "gateway.sqlite");
  const repo = join(root, "repo");
  await mkdir(repo);
  let gw = await openScriptedSqliteTestGateway(file, randomBytes(32), {});
  const recipient = qualityRecipient();
  const db = new Database(file, { readonly: true });
  let stopWorker = async () => {};
  const dataDir = join(root, "worker");

  const close = async () => {
    await gw.core.bots.stop();
    await stopWorker();
    await recipient.close();
    db.close();
    await gw.close();
  };

  try {
    const worker = await gw.addWorker("Quality worker");
    await useLiveProxy(gw, worker.workerId, { url, key, harnesses: [provider], allowedRoots: [repo] });

    if (replacementProfile) {
      await gw.api.saveProviderInstance({
        harness: provider,
        id: "quality-recovery",
        create: true,
        label: "Recovery",
        kind: ProviderProfileKind.CLIPROXYAPI,
        baseUrl: url,
        apiKey: key,
        workerIds: [worker.workerId],
      });
      await gw.api.setInstanceModels({ harness: provider, id: "quality-recovery", models: { custom: [model] } });
    }

    async function connect() {
      const runtime = ManagedRuntime.make(Journal.layer(join(root, "journal.sqlite")));
      const host = new WorkerHost({ runtime, dataDir, clientVersion: "quality" });

      const link = await openGatewayLink({
        baseUrl: gw.grpcUrl,
        credential: worker.credential,
        hello: {
          workerId: worker.workerId,
          ...(await runtime.runPromise(journalHello())),
          capabilities: workerCapabilities({ localWorker: false, fullAccess: false }),
          scratchRoot: join(dataDir, "scratch"),
          attachmentsRoot: host.attachmentsRoot,
        },
      });

      const serving = serveLink(link, host, runtime);
      stopWorker = async () => {
        link.close();
        await serving;
        await host.close();
        await runtime.dispose();
      };

      await liveProxyReady(gw, worker.workerId, [provider]);
    }

    await connect();
    await gw.api.setInstanceModels({ harness: provider, id: profile, models: { custom: [model] } });
    const projectId = (await gw.api.createProject({ name: "Quality" })).project!.id;

    const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: worker.workerId, rootPath: repo }))
      .workspace!.id;

    const account = (
      await gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Ticket desk",
        url: recipient.url,
        token: recipient.token,
        authKind: "headers",
      })
    ).account!;

    await gw.api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: account.revision,
      allBots: true,
      projectIds: [projectId],
    });
    const names = (await gw.api.testConnector({ accountId: account.id })).tools;
    expect(names.map((tool) => tool.remoteName).sort()).toEqual(["lookup", "submit"]);
    gw.core.bots.start();

    return {
      get gw() {
        return gw;
      },
      db,
      repo,
      projectId,
      workspaceId,
      recipient,
      names,
      close,
      async actor(kind: Actor) {
        const common = { provider, model, effort };

        if (kind === "bot")
          return (
            await gw.api.createBot({
              clientRequestId: crypto.randomUUID(),
              configuration: {
                ...common,
                name: "Quality",
                color: "#238659",
                shape: "round",
                workerId: worker.workerId,
                providerInstance: profile,
                approvalPolicy: "full_auto",
                webAccess: false,
                files: false,
              },
            })
          ).bot!.id;

        return (
          await gw.api.createThread({
            ...common,
            projectId,
            workspaceId,
            title: "Quality",
            providerProfileId: profile,
            permissionMode: PermissionMode.FULL_AUTO,
          })
        ).thread!.id;
      },
      async restart(loseSession: boolean, { gateway = false } = {}) {
        if (gateway) await gw.core.bots.stop();
        await stopWorker();
        stopWorker = async () => {};

        if (gateway) {
          await gw.close();
          gw = await openScriptedSqliteTestGateway(file, gw.secretsKey, {}, gw);
        }

        if (loseSession) await rename(dataDir, join(root, crypto.randomUUID()));

        if (!gateway) return connect();

        // The reopened gateway can still report the previous worker's applied version.
        const applied = db.query<{ applied_at: string }, [string]>(
          "SELECT applied_at FROM worker_configs WHERE worker_id=? AND applied_ok AND applied_version=version",
        );

        const lastApplied = () => applied.get(worker.workerId)?.applied_at;
        const previous = lastApplied();
        await connect();

        const ready = await eventually(
          async () => lastApplied(),
          (at) => !!at && at !== previous,
          60_000,
        );

        if (!ready || ready === previous) throw new Error("Missing worker acknowledgement after gateway restart");
        gw.core.bots.start();
      },
      session(id: string) {
        // The journal records the native ID actually returned by the harness. A cache entry may already
        // have been invalidated for the next turn (e.g. after reading conversation history).
        using journal = new Database(join(root, "journal.sqlite"), { readonly: true });

        return journal
          .query<{ id: string }, [string]>(
            "SELECT session_id id FROM native_session_ends WHERE thread_id=? AND harness='codex' ORDER BY rowid DESC LIMIT 1",
          )
          .get(id)?.id;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export type QualityStack = Awaited<ReturnType<typeof qualityStack>>;

/** Codex refuses an ordinary continuation when the saved rollout contained completed turns. */
async function switchAfterLoss(stack: QualityStack, id: string, text: string) {
  const thread = (await stack.gw.api.getThread({ threadId: id })).thread!;
  const target = thread.providerProfileId === profile ? "quality-recovery" : profile;

  const switched = await stack.gw.api.switchThreadProvider({
    message: { threadId: id, text, model, effort, clientRequestId: crypto.randomUUID() },
    provider,
    providerProfileId: target,
    expectedProvider: provider,
    expectedProviderProfileId: thread.providerProfileId,
    expectedProviderThreadId: thread.providerThreadId,
    expectedProviderBindingId: thread.providerBindingId,
  });

  return switched.turn!.id;
}

export async function qualityTurn(
  stack: QualityStack,
  actor: Actor,
  id: string,
  prompt: string,
  switchProfile = false,
) {
  const started = Date.now();
  const req = { text: prompt, clientRequestId: crypto.randomUUID() };
  const bot = actor === "bot";
  const { gw, db } = stack;

  const turn = bot
    ? (await gw.api.sendBotMessage({ ...req, botId: id })).turnId
    : switchProfile
      ? await switchAfterLoss(stack, id, prompt)
      : (await gw.api.sendMessage({ ...req, threadId: id })).turn!.id;

  const get = db.query<{ status: string }, [string]>(`SELECT status FROM ${bot ? "bot_turns" : "turns"} WHERE id=?`);

  const finished = await eventually(
    async () => get.get(turn),
    (r) => ["completed", "interrupted", "failed"].includes(r?.status ?? ""),
    120_000,
  );

  const texts = bot
    ? db
        .query<{ text: string }, [string, string]>(
          "SELECT text FROM bot_messages WHERE turn_id=? AND sender_id=? AND kind='message' ORDER BY seq",
        )
        .all(turn, id)
    : db
        .query<{ text: string }, [string]>(
          "SELECT content->'agentMessage'->>'text' AS text FROM thread_items WHERE turn_id=? AND type='agent_message' ORDER BY last_seq DESC LIMIT 1",
        )
        .all(turn);

  const usage = db
    .query<{ tokens: number | null; reportedUsd: number | null }, [string]>(
      `SELECT sum(CAST(totals->>'inputTokens' AS INTEGER)+CAST(totals->>'outputTokens' AS INTEGER)) AS tokens,
        CASE WHEN sum(CAST(coalesce(totals->>'unknownCostReports',0) AS INTEGER))=0 THEN sum(coalesce(totals->>'reportedCostUsd',0)) END AS reportedUsd
        FROM usage_counters WHERE ${bot ? "bot_turn_id" : "thread_turn_id"}=?`,
    )
    .get(turn);

  return {
    turn,
    status: finished?.status,
    text: texts.map((r) => r.text).join("\n"),
    ms: Date.now() - started,
    tokens: usage?.tokens ?? null,
    reportedUsd: usage?.reportedUsd ?? null,
    switchedProfile: switchProfile,
  };
}
