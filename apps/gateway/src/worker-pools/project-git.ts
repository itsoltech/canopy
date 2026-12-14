import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { z } from "zod";
import { ed25519KeyPair } from "../core/ssh-keys.ts";
import { InvalidError } from "../errors.ts";
import { GatewayStore } from "../store/store.ts";
import { probeGitHost, readGitRemote, validateGitRemote, validatePoolBranch } from "./git-remote.ts";
import type { PoolStore } from "./store.ts";

export { validatePoolBranch };

const changed = () => new InvalidError("The Git settings changed. Reopen the project and check the branch again.");

function previewSignal(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(25000);

  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function identity(store: PoolStore, project: string) {
  if (!z.uuid().safeParse(project).success) throw new InvalidError("Choose a project on this gateway.");

  const [active] = await store.actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql`
    SELECT id FROM projects WHERE id=${project} AND owner_user_id=${store.owner}
    AND kind='project' AND archived_at IS NULL`,
    ),
  );

  if (!active) throw new InvalidError("Choose an active project on this gateway.");

  return store.actions.run(GatewayStore.use((s) => s.poolGitIdentity(store.owner, project)));
}

type Key = NonNullable<Awaited<ReturnType<typeof identity>>>;

function settings(projectId: string, key?: Key, head = "") {
  return create(ui.PoolGitSettingsSchema, {
    projectId,
    ...(key && { publicKey: key.publicKey, revision: key.revision, ...key.remote }),
    ...(key && head && { head, checkoutRevision: key.checkout(head) }),
  });
}

function current(key: Key | undefined, revision: string) {
  if (!key || key.revision !== revision) throw changed();

  return key;
}

async function ensureIdle(store: PoolStore, project: string) {
  const [busy] = await store.actions.run(
    SqlClient.SqlClient.use(
      (sql) => sql`
    SELECT 1 FROM worker_pool_leases WHERE owner_user_id=${store.owner} AND project_id=${project}
    AND git_head<>'' AND state IN ('queued','creating','enrolling','copying') LIMIT 1`,
    ),
  );

  if (busy) throw new InvalidError("Wait for pending clones to finish or cancel their requests first.");
}

function updateKey(store: PoolStore, input: ui.PoolGitRequest) {
  const { projectId, action, revision } = input;

  return store.actions.transaction(async () => {
    const old = await identity(store, projectId);

    if (action === "generate" && old) return settings(projectId, old);

    if (action !== "generate") current(old, revision);
    await ensureIdle(store, projectId);

    if (action === "delete") {
      await store.actions.run(GatewayStore.use((s) => s.deletePoolGitIdentity(store.owner, projectId)));

      return settings(projectId);
    }

    const pair = ed25519KeyPair("canopy-project-" + projectId);
    await store.actions.run(
      GatewayStore.use((s) =>
        s.savePoolGitIdentity(
          store.owner,
          projectId,
          {
            revision: Bun.randomUUIDv7(),
            public_key: pair.public,
            url: "",
            branch: "",
            fingerprint: "",
          },
          pair.private,
        ),
      ),
    );

    return settings(projectId, await identity(store, projectId));
  });
}

/** Only an owner RPC can change the Git destination. Do not hold a SQLite transaction over SSH. */
export async function projectGit(store: PoolStore, input: ui.PoolGitRequest, signal: AbortSignal) {
  const { projectId, action, url, branch, fingerprint, revision } = input;

  if (["generate", "rotate", "delete"].includes(action)) return updateKey(store, input);

  const key = await identity(store, projectId);

  if (action === "get") return settings(projectId, key);
  const timeout = previewSignal(signal);

  if (action === "probe") {
    const pin = await probeGitHost(url, timeout);

    return create(ui.PoolGitSettingsSchema, { projectId, url, fingerprint: pin });
  }

  if (action !== "check" && action !== "save") throw new InvalidError("Choose a Git operation.");
  const previous = current(key, revision);
  const remote = action === "save" ? { url, branch, fingerprint } : previous.remote;
  validateGitRemote(remote);
  const head = await readGitRemote(remote, previous.open(), timeout);
  timeout.throwIfAborted();

  return store.actions.transaction(async () => {
    const fresh = current(await identity(store, projectId), revision);

    if (action === "check") return settings(projectId, fresh, head);
    await ensureIdle(store, projectId);
    const next = Bun.randomUUIDv7();
    await store.actions.run(
      GatewayStore.use((s) =>
        s.savePoolGitIdentity(
          store.owner,
          projectId,
          {
            ...remote,
            public_key: fresh.publicKey,
            revision: next,
          },
          fresh.open(),
        ),
      ),
    );

    return settings(projectId, current(await identity(store, projectId), next), head);
  });
}

/** Only the branch can vary from the project settings. Never keep a transaction open over SSH. */
export async function automatedCheckout(
  store: PoolStore,
  projectId: string,
  branches: readonly string[],
  branch: string | undefined,
  signal?: AbortSignal,
) {
  const key = await identity(store, projectId);

  if (!key?.remote.url) throw new InvalidError("Set up SSH for this project before using the pool.");
  const selected = branch ?? key.remote.branch;
  validatePoolBranch(selected);

  if (!branches.includes(selected)) throw new InvalidError("Choose a Git branch allowed by this pool.");
  const timeout = previewSignal(signal);
  const head = await readGitRemote({ ...key.remote, branch: selected }, key.open(), timeout);
  timeout.throwIfAborted();

  return store.actions.transaction(async () => {
    const fresh = current(await identity(store, projectId), key.revision);

    return { head, revision: fresh.checkout(head, selected), branch: selected };
  });
}

export async function verifiedCheckout(store: PoolStore, project: string, head: string, revision: string, branch = "") {
  const key = await identity(store, project);

  if (!key?.remote.url || !/^[0-9a-f]{40}$/.test(head) || key.checkout(head, branch) !== revision) throw changed();
  const remote = branch ? { ...key.remote, branch } : key.remote;
  validateGitRemote(remote);

  return { ...key, remote };
}
