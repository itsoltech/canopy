import { expect, test } from "bun:test";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Provider } from "@canopy/contracts";
import { sidebarUsageAccounts } from "@canopy/domain/sidebar-usage";
import { accountsText, usageSummary, usageSummaryMeters } from "@canopy/domain/usage-summary";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { startSqliteInstanceFixture } from "./support/instance-fixture.ts";

test("Claude's subscription limit reaches the sidebar before a conversation starts", async () => {
  const f = await startSqliteInstanceFixture({ providerAccountStatus: true });

  try {
    await f.save(Provider.CLAUDE, "claude-quota", undefined, "native", false, [
      { name: "CLAUDE_QUOTA_FIXTURE", value: "68" },
    ]);

    const row = await eventually(async () => {
      const { workers } = await f.gw.api.getOverview({});

      return usageSummary(sidebarUsageAccounts(workers), []).find(({ provider }) => provider === Provider.CLAUDE);
    }, Boolean);

    expect(row && usageSummaryMeters(row).map(({ window }) => window)).toMatchObject([
      { name: "Weekly Sonnet", percentLeft: 32 },
    ]);
    expect(f.records().some(({ event }) => event === "usage")).toBe(true);
    expect(f.inputs()).toEqual([]);
  } finally {
    await f.close();
  }
}, 25_000);

test("the sidebar merges verified duplicate Codex accounts across workers and keeps distinct accounts", async () => {
  const gateway = await startScriptedSqliteTestGateway();

  try {
    const { workerId: secondWorkerId, credential } = await gateway.addWorker("Second worker");
    const secondConnection = await gateway.connect(secondWorkerId, credential);
    const workers = async () => (await gateway.api.getOverview({})).workers;

    const ready = await eventually(workers, (items) =>
      items.some(({ id, appliedVersion }) => id === secondWorkerId && appliedVersion > 0n),
    );

    const now = Date.now();
    const sessionKey = crypto.randomUUID();
    const account = "a".repeat(64);
    const otherAccount = "b".repeat(64);

    const send = (
      worker: ScriptedTestGateway["worker"],
      workerId: string,
      usedPercent: number,
      sequence: number,
      accountKey?: string,
    ) => {
      const observedAt = timestampFromMs(now);
      observedAt.nanos += sequence;
      const windows = [{ key: "seven_day", usedPercent, windowMinutes: 10080 }];

      worker.link.send({
        case: "providerUsage",
        value: {
          provider: Provider.CODEX,
          profileId: "native",
          configVersion: ready.find(({ id }) => id === workerId)!.configVersion,
          accountKey: "c".repeat(64),
          snapshot: {
            observedAt,
            windows,
            ...(accountKey && { codexQuota: { accountKey, sessionKey, observedAt, windows } }),
          },
        },
      });
    };

    const reading = (items: Awaited<ReturnType<typeof workers>>, workerId: string) =>
      items.find(({ id }) => id === workerId)?.providerInstances.find(({ harness }) => harness === Provider.CODEX)
        ?.usage;

    const waitForReadings = (first: number, second: number) =>
      eventually(
        workers,
        (items) =>
          reading(items, gateway.workerId)?.windows[0]?.usedPercent === first &&
          reading(items, secondWorkerId)?.windows[0]?.usedPercent === second,
      );

    const row = (items: Awaited<ReturnType<typeof workers>>) =>
      usageSummary(sidebarUsageAccounts(items), []).find(({ provider }) => provider === Provider.CODEX);

    const left = (items: Awaited<ReturnType<typeof workers>>) =>
      row(items)
        ?.segments.flatMap(({ percentLeft }) => (percentLeft === undefined ? [] : [percentLeft]))
        .sort((a, b) => a - b);

    send(gateway.worker, gateway.workerId, 70, 1, account);
    send(secondConnection, secondWorkerId, 20, 2, account);
    expect(left(await waitForReadings(70, 20))).toEqual([80]);

    send(secondConnection, secondWorkerId, 30, 3, otherAccount);
    const distinct = await waitForReadings(70, 30);
    expect(left(distinct)).toEqual([30, 70]);
    expect(accountsText(row(distinct)!)).toBe("2 accounts");

    send(secondConnection, secondWorkerId, 50, 4);
    expect(left(await waitForReadings(70, 50))).toEqual([30, 50]);

    // A cached report replayed on login to WorkerLink can still identify the account.
    send(secondConnection, secondWorkerId, 25, 5, account);
    await waitForReadings(70, 25);
    const originalEpoch = reading(await workers(), secondWorkerId)?.codexQuota?.linkEpoch;
    expect(originalEpoch).toBeGreaterThan(0n);
    secondConnection.link.close();
    await eventually(workers, (items) => items.find(({ id }) => id === secondWorkerId)?.online === false);
    await gateway.connect(secondWorkerId, credential);

    const reconnected = await eventually(
      workers,
      (items) => items.find(({ id }) => id === secondWorkerId)?.online === true,
    );

    expect(reading(reconnected, secondWorkerId)?.codexQuota).toMatchObject({ accountKey: account, linkEpoch: 0n });
    expect(left(reconnected)).toEqual([75]);
  } finally {
    await gateway.close();
  }
}, 25_000);
