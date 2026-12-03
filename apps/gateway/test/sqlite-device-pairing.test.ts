import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDirs } from "@canopy/testing";
import { MobileDevices } from "../src/core/mobile-devices.ts";
import { PAIRING_CLIENT_LIMIT, PAIRING_GLOBAL_LIMIT } from "../src/core/pairing-attempts.ts";
import { gatewayRuntime } from "../src/runtime.ts";
import { openRelocationDatabase } from "../src/migration/sqlite-relocation.ts";
import type { CoreRuntime } from "../src/core/core-context.ts";

const temp = tempDirs();

test("two SQLite connections exchange a Desktop pairing once and enforce owner and revocation through restart", async () => {
  const path = join(temp("canopy-device-pairing-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: path });
  const owner = randomUUID();
  const other = randomUUID();
  using db = openRelocationDatabase(path);
  const user = db.query("INSERT INTO users (id,email,display_name,role) VALUES(?,?,'Fixture','admin')");
  user.run(owner, "owner@localhost");
  user.run(other, "other@localhost");
  const env = { CANOPY_SQLITE_PATH: path, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") };
  const first = gatewayRuntime(env);
  const second = gatewayRuntime(env);

  const devices = (runtime: ReturnType<typeof gatewayRuntime>, userId: string) =>
    new MobileDevices({
      runtime,
      userId,
      publish: () => {},
      network: () => ({ origins: () => ["https://127.0.0.1:1"], fingerprint: "a".repeat(64) }),
    });

  const a = devices(first, owner);
  const b = devices(second, owner);
  let token: string;
  let id: string;

  try {
    const invitation = await a.create("desktop");

    const exchange = create(ui.ExchangeMobilePairingRequestSchema, {
      code: invitation.code,
      name: "Desktop",
      platform: "linux",
    });

    await expect(devices(second, other).exchange(exchange, "desktop")).rejects.toThrow(
      "invalid, expired, revoked or already used",
    );
    await expect(
      a.exchange(create(ui.ExchangeMobilePairingRequestSchema, { ...exchange, platform: "ios" })),
    ).rejects.toThrow("invalid, expired, revoked or already used");

    const results = await Promise.allSettled([a.exchange(exchange, "desktop"), b.exchange(exchange, "desktop")]);
    const success = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    expect(success.length).toBe(1);
    const failed = results.find((r) => r.status === "rejected");
    expect(failed?.reason instanceof ConnectError && failed.reason.code).toBe(Code.Unauthenticated);
    token = success[0]!.deviceToken;
    id = success[0]!.device!.id;
    expect(success[0]!.device?.lastSeenAt).toBeUndefined();
    expect((await a.list()).pairings[0]?.deviceId).toBe(id);
    expect(await devices(second, other).authenticate(token)).toBeUndefined();
    expect(db.query("SELECT count(*) AS n FROM audit_log WHERE action='desktop.pair' AND target_id=?").get(id)).toEqual(
      { n: 1 },
    );
  } finally {
    await Promise.all([first.dispose(), second.dispose()]);
  }

  const restart = gatewayRuntime(env);

  try {
    const reopened = devices(restart, owner);
    expect(await reopened.authenticate(token)).toEqual({ deviceId: id, userId: owner, clientKind: "desktop" });
    expect((await reopened.list()).devices.find((d) => d.id === id)?.lastSeenAt).toBeDefined();
    await reopened.revoke(id, "device");
    expect(await reopened.authenticate(token)).toBeUndefined();
  } finally {
    await restart.dispose();
  }
});

async function ownerDatabase() {
  const path = join(temp("canopy-device-auth-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: path });
  const owner = randomUUID();
  const db = openRelocationDatabase(path);
  db.query("INSERT INTO users (id,email,display_name,role) VALUES(?,?,'Fixture','admin')").run(
    owner,
    "owner@localhost",
  );
  db.close();
  const runtime = gatewayRuntime({ CANOPY_SQLITE_PATH: path, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") });

  return { runtime, owner };
}

test("one client address exhausting its pairing budget does not block another address", async () => {
  const { runtime, owner } = await ownerDatabase();
  let now = 1_000_000;

  const devices = new MobileDevices({
    runtime,
    userId: owner,
    publish: () => {},
    network: () => ({ origins: () => ["https://127.0.0.1:1"], fingerprint: "a".repeat(64) }),
    now: () => now,
  });

  const request = (code: string) =>
    create(ui.ExchangeMobilePairingRequestSchema, { code, name: "Phone", platform: "ios" });

  const wrong = request("0000-0000-0000-0000");

  const code = async (call: Promise<unknown>) =>
    call.then(
      () => undefined,
      (error) => ConnectError.from(error).code,
    );

  try {
    // Bad names and platforms spend neither the client's budget nor the process ceiling.
    const metadata = create(ui.ExchangeMobilePairingRequestSchema, { code: "0", name: "Phone", platform: "web" });

    for (let i = 0; i < PAIRING_GLOBAL_LIMIT + 10; i++)
      expect(await code(devices.exchange(metadata, "mobile", "192.0.2.200"))).toBe(Code.InvalidArgument);

    const early = await devices.create();
    expect(await code(devices.exchange(request(early.code), "mobile", "198.51.100.200"))).toBeUndefined();

    for (let i = 0; i < PAIRING_CLIENT_LIMIT; i++)
      expect(await code(devices.exchange(wrong, "mobile", "::ffff:192.0.2.1"))).toBe(Code.Unauthenticated);

    const invitation = await devices.create();
    expect(await code(devices.exchange(request(invitation.code), "mobile", "192.0.2.1"))).toBe(Code.ResourceExhausted);

    // The same IPv6 /64 is one client; a neighbouring /64 is another.
    for (let i = 0; i < PAIRING_CLIENT_LIMIT; i++) await code(devices.exchange(wrong, "mobile", `2001:db8::${i + 1}`));
    expect(await code(devices.exchange(wrong, "mobile", "2001:db8:0:0:ffff::9"))).toBe(Code.ResourceExhausted);
    expect(await code(devices.exchange(wrong, "mobile", "2001:db8:0:1::9"))).toBe(Code.Unauthenticated);
    expect(await code(devices.exchange(request(invitation.code), "mobile", "198.51.100.7"))).toBeUndefined();

    // A higher process ceiling still bounds many addresses together.
    let spent = 2 * PAIRING_CLIENT_LIMIT + 3;

    for (let host = 1; spent < PAIRING_GLOBAL_LIMIT; host++, spent++)
      expect(await code(devices.exchange(wrong, "mobile", `203.0.113.${host}`))).toBe(Code.Unauthenticated);
    expect(await code(devices.exchange(wrong, "mobile", "198.51.100.8"))).toBe(Code.ResourceExhausted);

    now += 60_000;
    expect(await code(devices.exchange(wrong, "mobile", "192.0.2.1"))).toBe(Code.Unauthenticated);
  } finally {
    await runtime.dispose();
  }
});

test("cached device authentication skips repeated reads and a revoke wins over racing reads and admissions", async () => {
  const { runtime, owner } = await ownerDatabase();
  let reads = 0;
  let hold: Promise<void> | undefined;

  // Counts database round trips and can hold a finished read before it returns to the caller.
  const runPromise: CoreRuntime["runPromise"] = (effect, options) => {
    reads++;
    const gate = hold;
    const result = runtime.runPromise(effect, options);

    return gate ? result.then(async (value) => gate.then(() => value)) : result;
  };

  // The managed runtime's methods close over the runtime itself, so a shallow copy shares its state.
  const counted: CoreRuntime = { ...runtime, runPromise };

  const fresh = () =>
    new MobileDevices({
      runtime: counted,
      userId: owner,
      publish: () => {},
      network: () => ({ origins: () => ["https://127.0.0.1:1"], fingerprint: "a".repeat(64) }),
    });

  const devices = fresh();

  const pair = async (name: string) => {
    const { code } = await devices.create();

    const paired = await devices.exchange(
      create(ui.ExchangeMobilePairingRequestSchema, { code, name, platform: "ios" }),
      "mobile",
      "192.0.2.1",
    );

    return { token: paired.deviceToken, id: paired.device?.id ?? "" };
  };

  try {
    const first = await pair("Cached phone");
    reads = 0;
    expect((await devices.authenticate(first.token))?.deviceId).toBe(first.id);
    const controller = new AbortController();
    const admitted = await devices.admit(first.token, controller);
    expect(admitted?.identity.deviceId).toBe(first.id);
    expect(reads).toBe(1);

    // Revocation commits before its synchronous cleanup; a cached admission in that gap is aborted by it.
    const revoking = devices.revoke(first.id, "device");
    const racing = new AbortController();
    expect((await devices.admit(first.token, racing))?.identity.deviceId).toBe(first.id);
    await revoking;
    expect(controller.signal.aborted).toBe(true);
    expect(racing.signal.aborted).toBe(true);
    reads = 0;
    expect(await devices.authenticate(first.token)).toBeUndefined();
    expect(reads).toBe(1);

    // A read that saw the device before the revoke committed cannot admit it afterwards.
    const second = await pair("Racing phone");
    const reader = fresh();
    const gate = Promise.withResolvers<void>();
    hold = gate.promise;
    const late = new AbortController();
    const pending = reader.admit(second.token, late);
    hold = undefined;
    await reader.revoke(second.id, "device");
    gate.resolve();
    expect(await pending).toBeUndefined();
    expect(late.signal.aborted).toBe(false);
    expect(await reader.authenticate(second.token)).toBeUndefined();
  } finally {
    await runtime.dispose();
  }
});
