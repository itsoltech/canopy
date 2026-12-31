import { pinnedCertificate } from "@canopy/transport";
import { networkPort } from "../runtime.ts";
import { CutoverError } from "./cutover-files.ts";
import type { CutoverHost } from "./cutover-host.ts";
import type { CutoverRoutes, DesktopCutoverDevice } from "@canopy/domain/cutover-protocol";
import { openRelocationDatabase } from "./sqlite-relocation.ts";
import { inspectDatabase } from "./migration-database.ts";
import { requiredSqlitePath } from "../database-path.ts";

export function cutoverRoutes(host: CutoverHost, fingerprint: string | null): CutoverRoutes | undefined {
  if (!fingerprint || host.networkOrigins.length === 0) return undefined;

  return { fingerprint, addresses: host.networkOrigins };
}

export async function readCutoverRoutes(host: CutoverHost) {
  if (host.networkOrigins.length === 0) return undefined;
  const snapshot = await inspectDatabase(host.env);

  return cutoverRoutes(host, snapshot.certificateSha256);
}

function localNetworkPort(host: CutoverHost) {
  const origin = host.networkOrigins[0];

  if (!origin) throw new CutoverError("Configure a pinned Network access origin for this Desktop migration.");

  return networkPort(host.env) ?? Number(new URL(origin).port || 443);
}

export async function verifyCutoverRoutes(host: CutoverHost, routes: CutoverRoutes) {
  const port = localNetworkPort(host);

  try {
    await pinnedCertificate(`https://127.0.0.1:${port}`, routes.fingerprint, AbortSignal.timeout(5000));
  } catch {
    throw new CutoverError("The destination Network access listener did not present the restored certificate.");
  }
}

export async function installDesktopDevice(host: CutoverHost, device: DesktopCutoverDevice) {
  const port = localNetworkPort(host);
  const email = host.env["CANOPY_DEV_USER_EMAIL"] ?? "dev@localhost";
  using db = openRelocationDatabase(requiredSqlitePath(host.env));
  db.transaction(() => {
    const owner = db
      .query<{ id: string }, [string]>("SELECT id FROM users WHERE email=? AND disabled_at IS NULL")
      .get(email);

    if (!owner) throw new CutoverError("The configured gateway owner does not exist or is disabled.");

    const added = db
      .query(`INSERT INTO mobile_devices(id,owner_user_id,name,platform,token_hash,pairing_version,client_kind)
      VALUES(?,?,?,?,?,2,'desktop') ON CONFLICT DO NOTHING`)
      .run(device.id, owner.id, device.name, device.platform, device.tokenHash);

    if (added.changes) {
      db.query(
        "INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id) VALUES(?,?,'desktop.pair','mobile_device',?)",
      ).run(Bun.randomUUIDv7(), owner.id, device.id);
    } else if (
      !db
        .query(`SELECT 1 FROM mobile_devices WHERE id=? AND owner_user_id=? AND name=? AND platform=? AND token_hash=?
      AND revoked_at IS NULL AND pairing_version=2 AND client_kind='desktop'`)
        .get(device.id, owner.id, device.name, device.platform, device.tokenHash)
    )
      throw new CutoverError("The target could not register this Desktop.");

    const enabled = db
      .query(`INSERT INTO network_access(owner_user_id,enabled,port) VALUES(?,1,?)
      ON CONFLICT(singleton) DO UPDATE SET enabled=1,port=excluded.port,updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now')
      WHERE network_access.owner_user_id=excluded.owner_user_id`)
      .run(owner.id, port);

    if (!enabled.changes)
      throw new CutoverError("The destination Network access owner differs from the restored Desktop.");
  }).immediate();
}
