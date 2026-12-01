import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { tempDirs } from "@canopy/testing";
import { MobileDevices } from "../src/core/mobile-devices.ts";
import { gatewayRuntime } from "../src/runtime.ts";
import { openRelocationDatabase } from "../src/migration/sqlite-relocation.ts";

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
