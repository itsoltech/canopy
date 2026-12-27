import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { validTailscaleSecret, usesTailnet, applyPoolRoute } from "@canopy/domain/pool-editor";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { isIP } from "node:net";
import { localWorkerAddress } from "../core/worker-ssh-command.ts";
import { InvalidError } from "../errors.ts";
import { isTailnetAddress } from "../network/addresses.ts";
import { SettingsStore } from "../store/settings.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { GatewayStore } from "../store/store.ts";
import type { PoolTemplate } from "./driver.ts";
import { PoolNetworkError } from "./network-error.ts";
import type { PoolStore } from "./store.ts";
import { joinKey, tailscaleAccess } from "./tailscale-api.ts";
import { httpsOrigin } from "./templates.ts";

const validOrigin = Schema.is(httpsOrigin);

async function networkRevision(store: PoolStore) {
  const [row] = await store.actions.run(
    SqlClient.SqlClient.use((sql) =>
      isSqlite(sql)
        ? sql<{ revision: string }>`SELECT revision FROM worker_pool_network WHERE owner_user_id=${store.owner}`
        : Effect.succeed([]),
    ),
  );

  return row?.revision ?? "";
}

export async function savePoolTailscale(store: PoolStore, input: ui.PoolTailscaleRequest, signal?: AbortSignal) {
  const { owner, actions } = store;
  const { revision, clientSecret, remove } = input;
  const stale = () => new InvalidError("The Tailscale settings changed. Reopen them and try again.");

  if (revision !== (await networkRevision(store))) throw stale();

  if (remove) {
    if (!revision || clientSecret) throw stale();
  } else {
    if (!validTailscaleSecret(clientSecret))
      throw new InvalidError("Enter a Tailscale OAuth client secret starting with “tskey-client-”.");
    // Authorization is checked before taking the SQLite writer lock. No device or auth key is created.
    await tailscaleAccess(clientSecret, signal);
  }

  await actions.transaction(async () => {
    signal?.throwIfAborted();

    if (revision !== (await networkRevision(store))) throw stale();

    if (remove) {
      const [used] = await actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`
        SELECT 1 FROM worker_pool_configurations WHERE owner_user_id=${owner}
        AND json_extract(config,'$.connectionMode')='tailscale' LIMIT 1`,
        ),
      );

      if (used)
        throw new InvalidError("Pools still use Tailscale. Switch them to a direct connection before removing it.");
      await actions.run(
        SqlClient.SqlClient.use((sql) => sql`DELETE FROM worker_pool_network WHERE owner_user_id=${owner}`),
      );
    } else {
      await actions.run(GatewayStore.use((s) => s.writePoolNetwork(owner, Bun.randomUUIDv7(), clientSecret)));
    }
  });
}

// Never accept a client-supplied host or TLS pin as the relay target.
function tailnet(store: PoolStore) {
  const network = store.core.network;

  if (!network?.listening || !network.fingerprint) return;

  const address = network
    .addresses()
    .find(({ kind, host }) => kind === "tailscale" && isIP(host) && isTailnetAddress(host));

  return address ? { gatewayUrl: address.origin, fingerprint: network.fingerprint } : undefined;
}

export async function workerConnection(store: PoolStore) {
  const { workerGatewayUrl } = await store.actions.run(SettingsStore.use((s) => s.user(store.owner)));
  const network = store.core.network;
  const origins = network?.origins() ?? [];
  const address = [workerGatewayUrl, ...origins].find((url) => validOrigin(url) && !localWorkerAddress(url));
  const gatewayUrl = address ? new URL(address).origin : "";

  const fingerprint =
    network?.listening && origins.some((url) => URL.parse(url)?.origin === gatewayUrl) ? network.fingerprint : "";

  const route = tailnet(store);

  const local =
    network?.listening && network.allowsLan
      ? network.addresses().find((a) => a.kind === "lan" && !localWorkerAddress(a.origin))
      : undefined;

  const dockerUrl =
    local?.origin ?? (network?.listening && network.unrestricted ? "https://host.docker.internal:" + network.port : "");

  return create(ui.PoolConnectionDefaultsSchema, {
    gatewayUrl,
    fingerprint,
    tailscaleUrl: route?.gatewayUrl ?? "",
    tailscaleFingerprint: route?.fingerprint ?? "",
    tailscaleRevision: await networkRevision(store),
    dockerUrl,
    dockerFingerprint: dockerUrl ? (network?.fingerprint ?? "") : "",
  });
}

export async function resolveConnection(store: PoolStore, input: ui.PoolConfiguration) {
  const { connectionMode } = input;

  if (!connectionMode || connectionMode === "direct" || connectionMode === "tunnel") return input;

  if (connectionMode !== "auto" && connectionMode !== "tailscale")
    throw new InvalidError("Unknown connection mode. Choose a worker connection again.");

  const defaults = await workerConnection(store);
  const tailscale = usesTailnet(input, defaults);

  if (tailscale && !defaults.tailscaleRevision) throw missing();

  const resolved = { ...input };
  applyPoolRoute(resolved, defaults);
  resolved.connectionMode = tailscale ? "tailscale" : "direct";

  return resolved;
}

function missing() {
  return new PoolNetworkError("Tailscale isn’t configured. Set it up for worker pools first.");
}

export function requirePoolConnection(store: PoolStore, template: PoolTemplate) {
  const route = tailnet(store);

  if (!route)
    throw new PoolNetworkError(
      "No Tailscale address is available. Connect the gateway to Tailscale and allow it in Network access.",
    );

  if (route.fingerprint !== template.fingerprint)
    throw new PoolNetworkError("The gateway certificate changed. Edit the pool to use the current certificate.");

  return route;
}

async function secret(store: PoolStore) {
  const value = await store.actions.run(GatewayStore.use((s) => s.readPoolNetwork(store.owner)));

  if (!value) throw missing();

  return value;
}

export async function checkPoolNetwork(store: PoolStore, template: PoolTemplate, signal?: AbortSignal) {
  if (!template.tailscale) return;
  requirePoolConnection(store, template);
  await tailscaleAccess(await secret(store), signal);
}

export async function poolNetwork(store: PoolStore, template: PoolTemplate, signal?: AbortSignal) {
  const route = requirePoolConnection(store, template);
  const key = await joinKey(await secret(store), signal);
  signal?.throwIfAborted();

  return { ...route, key };
}
