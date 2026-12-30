import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Provider, ProviderProfileKind } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { failurePresentation } from "@canopy/client-state/failure-presentation";
import { eventually } from "./support/gateway.ts";
import { startInstanceFixture, startSqliteInstanceFixture, type InstanceFixture } from "./support/instance-fixture.ts";

describe("Codex combined audio limit", () => {
  let f: Awaited<ReturnType<typeof startSqliteInstanceFixture>>;

  beforeAll(async () => {
    f = await startSqliteInstanceFixture();
    await f.save(Provider.CODEX, "default");
    await f.save(Provider.CODEX, "studio", ProviderProfileKind.CLIPROXYAPI, "studio", true);
  }, 30_000);

  afterAll(async () => {
    await f?.close();
  });

  test("a text message continues once with the same profile after restart", async () => {
    const source = await f.thread(Provider.CODEX, "studio");
    const threadId = source.id;
    const current = async () => (await f.gw.api.getThread({ threadId })).thread!;
    const send = async (text: string) => f.finished(threadId, (await f.send(threadId, text)).id);
    const task = "Compare the vocals with the first mix.";
    const before = f.inputs().length;

    expect(await send("FAIL:bad-request")).toMatchObject({ status: "failed", errorCode: "badRequest" });
    expect((await send(task)).status).toBe("completed");
    expect((await current()).providerThreadId).toBe(source.providerThreadId);
    const failure = await send("FAIL:audio-limit");
    expect(failure).toMatchObject({ status: "failed", errorCode: "badRequest", errorClass: "combined_audio_limit" });
    await f.restartGateway();
    await f.restartWorker();

    const request = { threadId, text: "Continue with shorter clips.", clientRequestId: crypto.randomUUID() };
    const next = (await f.gw.api.sendMessage(request)).turn!;
    expect((await f.finished(threadId, next.id)).status).toBe("completed");
    const resumed = await current();
    expect(resumed).toMatchObject({
      id: threadId,
      provider: Provider.CODEX,
      providerProfileId: "studio",
      cwd: source.cwd,
      providerBindingId: next.id,
    });
    expect(resumed.providerThreadId).not.toBe(source.providerThreadId);
    expect((await f.gw.api.sendMessage(request)).turn?.id).toBe(next.id);
    expect((await send("Check the output.")).status).toBe("completed");
    expect((await current()).providerThreadId).toBe(resumed.providerThreadId);

    const inputs = f.inputs().slice(before);
    expect(inputs.map((i) => i.parts.map((p) => p.text))).toEqual([
      ["FAIL:bad-request"],
      [task],
      ["FAIL:audio-limit"],
      [request.text],
      ["Check the output."],
    ]);
    const prior = inputs[3]!.additionalContext?.["canopy.priorConversation"];
    expect(prior?.kind).toBe("untrusted");
    expect(prior?.value).toContain(task);
    expect(prior?.value).toContain("vocals.wav");
    expect(prior?.value).toContain("Vocal excerpt");
    expect(prior?.value).not.toContain("UklGRkZJWFQ=");
    expect(prior?.value).not.toContain(request.text);
    expect(inputs[4]!.additionalContext?.["canopy.priorConversation"]).toBeUndefined();
  }, 30_000);

  test("a queued message recovers before an already queued profile change", async () => {
    const source = await f.thread(Provider.CODEX);
    const threadId = source.id;
    const before = f.inputs().length;
    const hold = `audio-${threadId}`;
    const failed = await f.send(threadId, `FAIL:audio-limit HOLD:${hold}`);

    try {
      const next = await f.send(threadId, "Continue with the transcript.");

      const change = {
        message: { threadId, text: "Check the mix.", clientRequestId: crypto.randomUUID() },
        expectedProvider: source.provider,
        expectedProviderProfileId: source.providerProfileId,
        expectedProviderThreadId: source.providerThreadId,
        expectedProviderBindingId: source.providerBindingId,
        provider: Provider.CODEX,
        providerProfileId: "studio",
      };

      const switched = (await f.gw.api.switchThreadProvider(change)).turn!;
      const followup = await f.send(threadId, "Summarize the result.");
      await f.release(hold);
      expect((await f.finished(threadId, failed.id)).errorClass).toBe("combined_audio_limit");
      expect((await f.finished(threadId, next.id)).status).toBe("completed");
      expect((await f.finished(threadId, switched.id)).status).toBe("completed");
      expect((await f.finished(threadId, followup.id)).status).toBe("completed");
      expect((await f.gw.api.switchThreadProvider(change)).turn?.id).toBe(switched.id);
      expect(
        f
          .inputs()
          .slice(before)
          .map((i) => i.profile),
      ).toEqual(["default", "default", "studio", "studio"]);
    } finally {
      await f.release(hold);
    }
  }, 30_000);
});

describe.skipIf(!dockerAvailable)("Codex connections over the gateway↔worker link", () => {
  let f: InstanceFixture;
  beforeAll(async () => {
    f = await startInstanceFixture();
  }, 60_000);
  afterAll(async () => {
    await f?.close();
  });

  test("a proxy thread resumes after a worker restart with the same instance and provider", async () => {
    await f.save(Provider.CODEX, "proxy", ProviderProfileKind.CLIPROXYAPI);
    const thread = await f.thread(Provider.CODEX);
    const first = await f.send(thread.id, "Cześć");
    expect((await f.finished(thread.id, first.id)).status).toBe("completed");
    await f.restartWorker();
    const resumed = await f.send(thread.id, "Continue");
    expect((await f.finished(thread.id, resumed.id)).status).toBe("completed");
    expect(
      f
        .records()
        .filter((r) => r.event === "turn")
        .map((r) => r.provider),
    ).toEqual(["canopy_native", "canopy_native"]);
    expect(f.records().find((r) => r.event === "thread/resume")?.session).toBe(thread.providerThreadId);
  }, 30_000);

  test("a refused provider switch has a specific explanation and a provider settings action", async () => {
    const thread = await f.thread(Provider.CODEX);
    const sent = await f.send(thread.id, "FAIL:provider-switch");
    const failed = await f.finished(thread.id, sent.id);
    expect(failed).toMatchObject({ status: "failed", errorCode: "HARNESS_ERROR", errorClass: "connection_changed" });
    const shown = failurePresentation(failed.error, failed.errorClass, true);
    expect(shown).toMatchObject({
      settings: true,
      model: false,
      proxy: false,
      explanation:
        "Codex could not use this thread with the current connection. Restore its previous connection in provider settings, then retry.",
    });
    const retry = await f.send(thread.id, "Cześć after restoring the connection");
    expect((await f.finished(thread.id, retry.id)).status).toBe("completed");
  }, 30_000);

  test("an older worker never receives the rejected audio again and can recover after an update", async () => {
    await f.save(Provider.CODEX, "legacy");
    const source = await f.thread(Provider.CODEX);
    const threadId = source.id;
    const current = async () => (await f.gw.api.getThread({ threadId })).thread!;
    const send = async (text: string) => f.finished(threadId, (await f.send(threadId, text)).id);
    const supported = f.gw.core.link.connections.get(f.workerId)!.hello.capabilities;
    await f.disconnect();
    await f.reconnect(
      f.gw.grpcUrl,
      supported.filter((c) => c !== "thread_provider_switch_v1"),
    );

    try {
      expect((await eventually(current, (t) => !t.canSwitchProvider)).canSwitchProvider).toBe(false);
      expect((await send("FAIL:audio-limit")).errorClass).toBe("combined_audio_limit");
      const before = f.inputs().length;
      expect(await send("Continue")).toMatchObject({
        status: "failed",
        errorCode: "PROVIDER_SWITCH_UNSUPPORTED",
        errorClass: "worker_update_required",
      });
      expect(f.inputs()).toHaveLength(before);
      expect((await current()).providerThreadId).toBe(source.providerThreadId);
    } finally {
      await f.disconnect();
      await f.reconnect();
    }

    expect((await eventually(current, (t) => t.canSwitchProvider)).canSwitchProvider).toBe(true);
    expect((await send("Continue")).status).toBe("completed");
    expect((await current()).providerThreadId).not.toBe(source.providerThreadId);
    expect(f.inputs().at(-1)?.additionalContext?.["canopy.priorConversation"]?.value).toContain("vocals.wav");
  }, 30_000);
});
