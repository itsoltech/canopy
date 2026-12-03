import { expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { dirname } from "node:path";
import { Code, createClient, type Client } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { routedPinnedTransport } from "@canopy/transport";
import { SqlClient } from "effect/sql";
import { ComputerStore } from "../../../apps/gateway/src/computers/store.ts";
import { mountMobileNetwork } from "../../../apps/gateway/src/network/devices.ts";
import { NetworkAccess } from "../../../apps/gateway/src/network/network.ts";
import { rpcError } from "./gateway-relocation-data.ts";
import { SERVICE_TOKEN } from "./gateway-rpc.ts";
import { startSqliteTestGateway } from "./gateway-sqlite.ts";

type Api = Client<typeof ui.GatewayService>;

async function assertError(call: Promise<unknown>, code: Code, rawMessage?: string) {
  expect(await rpcError(call)).toMatchObject({ code, ...(rawMessage && { rawMessage }) });
}

export async function assertUngated(api: Api, installationId: string) {
  expect((await api.getClientCapabilities({})).serverSqliteMigration).toBeUndefined();
  expect((await api.getSettings({})).user).toBeDefined();
  await assertError(api.acknowledgeServerSqliteMigration({ installationId }), Code.FailedPrecondition);
}

const blocked = (call: Promise<unknown>) =>
  assertError(call, Code.FailedPrecondition, "Server SQLite migration acknowledgment required");

export async function assertPending(api: Api, file: string, installationId: string, docker: boolean) {
  expect((await api.getClientCapabilities({})).serverSqliteMigration).toMatchObject({
    installationId,
    databaseDirectory: dirname(file),
    docker,
  });
  await assertError(api.acknowledgeServerSqliteMigration({ installationId: randomUUID() }), Code.FailedPrecondition);
  await blocked(api.createProject({ name: "Pending migration" }));
  await blocked(api.getSettings({}));
  await blocked(api.watchOverview({}, { timeoutMs: 3000 })[Symbol.asyncIterator]().next());
  await blocked(api.updateNetworkAccess({ action: "set_enabled", enabled: false }));
  expect((await api.getUpdates({})).gatewayInstallKind).toBe(docker ? "docker" : "source");
}

async function pairWhilePending(api: Api) {
  const invitation = await api.createMobilePairing({});
  const routes = invitation.routes!;
  const client = (token?: string) => createClient(ui.GatewayService, routedPinnedTransport(routes, token).transport);
  const exchange = createClient(ui.MobilePairingService, routedPinnedTransport(routes).transport);

  const device = await exchange.exchangeMobilePairing({
    code: invitation.code,
    name: "Migration phone",
    platform: "ios",
  });

  return { client, id: device.device!.id, phone: client(device.deviceToken) };
}

export async function acknowledgeAfterRestart(file: string, key: Buffer, installationId: string) {
  const desktop = await startSqliteTestGateway(file, key, { role: "desktop" });

  try {
    await assertUngated(desktop.api, installationId);
  } finally {
    await desktop.close();
  }

  const gateway = await startSqliteTestGateway(file, key, { role: "server", updates: { kind: "docker" } });

  const network = new NetworkAccess({
    store: new ComputerStore(gateway.runtime, gateway.userId, key),
    host: "127.0.0.1",
  });

  gateway.core.network = network;
  const unmount = mountMobileNetwork(gateway.core, network);

  try {
    await network.start();
    await assertPending(gateway.api, file, installationId, true);
    await gateway.api.updateNetworkAccess({ action: "set_enabled", enabled: true });
    const { client, phone, id } = await pairWhilePending(gateway.api);
    const acknowledge = (api: Api) => api.acknowledgeServerSqliteMigration({ installationId });

    expect((await phone.getClientCapabilities({})).serverSqliteMigration?.installationId).toBe(installationId);
    await blocked(phone.listThreads({}));
    await assertError(acknowledge(client()), Code.Unauthenticated);
    // The process token never authenticates on Network access, so it cannot mint an owner credential via pairing.
    const publicServiceToken = client(SERVICE_TOKEN);
    await assertError(publicServiceToken.getClientCapabilities({}), Code.Unauthenticated);
    await assertError(acknowledge(publicServiceToken), Code.Unauthenticated);
    await assertError(publicServiceToken.createMobilePairing({}), Code.Unauthenticated);

    const otherOwner = await gateway.runtime.runPromise(
      GatewayStore.use((store) => store.ensureUser("other@test.invalid", "Other")),
    );

    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql`UPDATE mobile_devices SET owner_user_id=${otherOwner} WHERE id=${id}`),
    );
    // Edits outside revoke() must reset cached device authentication.
    gateway.core.mobile.reset();
    await assertError(acknowledge(phone), Code.Unauthenticated);
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql`UPDATE mobile_devices SET owner_user_id=${gateway.userId} WHERE id=${id}`),
    );
    await gateway.api.revokeMobileDevice({ id });
    await assertError(acknowledge(phone), Code.Unauthenticated);

    const owner = await pairWhilePending(gateway.api);
    await blocked(owner.phone.getOverview({}));
    const authority = file + ".authority";
    renameSync(authority, authority + ".offline");

    try {
      await assertError(
        acknowledge(owner.phone),
        Code.FailedPrecondition,
        "Could not verify or save this SQLite migration acknowledgment",
      );
      await blocked(owner.phone.getOverview({}));
    } finally {
      renameSync(authority + ".offline", authority);
    }

    await acknowledge(owner.phone);
    expect((await gateway.api.getClientCapabilities({})).serverSqliteMigration).toBeUndefined();
    expect((await owner.phone.getSettings({})).user?.timezone).toBe("Pacific/Chatham");
    await acknowledge(gateway.api);
    await gateway.api.updateNetworkAccess({ action: "set_enabled", enabled: false });
  } finally {
    unmount();
    await network.close();
    await gateway.close();
  }
}
