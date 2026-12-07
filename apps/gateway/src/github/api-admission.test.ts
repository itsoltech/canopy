import { GitHubBusy } from "./api-admission.ts";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { encryptSecret } from "@canopy/db/secrets";
import { ManagedRuntime, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { GitHubAccess, type RunGitHub } from "./access.ts";
import { GitHubClient } from "./client.ts";
import { GitHubHttp, type GitHubOptions } from "./http.ts";
import { mutationQueue } from "./mutation-http.ts";
import { githubStore } from "./store.ts";

async function setup(options: GitHubOptions) {
  const dir = await mkdtemp(join(tmpdir(), "canopy-github-admission-"));
  const file = join(dir, "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });
  const runtime = ManagedRuntime.make(sqliteLayer(file));
  const sql = await runtime.runPromise(SqlClient.SqlClient);
  const key = Buffer.alloc(32, 1);
  const store = githubStore(sql, key);
  const run: RunGitHub = (use) => runtime.runPromise(use(store));
  const owner = crypto.randomUUID();
  const id = crypto.randomUUID();
  const http = new GitHubHttp(options);

  const pair = {
    clientId: "client",
    accessToken: "fixture-access",
    refreshToken: "fixture-refresh",
    expiresAt: http.now() + 3_600_000,
    refreshExpiresAt: http.now() + 9_000_000,
  };

  await runtime.runPromise(
    sql`INSERT INTO users (id,email,display_name,role) VALUES (${owner},'admission@example.test','Owner','user')`,
  );
  await runtime.runPromise(sql`INSERT INTO github_accounts (id,owner_user_id,github_user_id,login,auth_kind,status,credentials,key_id)
    VALUES (${id},${owner},'42','test','device','connected',${encryptSecret(key, JSON.stringify(pair))},'fixture')`);

  const access = new GitHubAccess(run, http, owner, async () => {
    throw new Error("Unexpected PAT lookup");
  });

  const client = new GitHubClient(access);

  return {
    run,
    client,
    access,
    http,
    id,
    async [Symbol.asyncDispose]() {
      await client.stop();
      await runtime.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("a retry releases its slot for mutation preflight and cannot dispatch again until the write completes", async () => {
  let calls = 0;
  let now = Date.UTC(2026, 11, 4);
  const backoff = Promise.withResolvers<number>();
  const resumeRetry = Promise.withResolvers<void>();
  const preflight = Promise.withResolvers<void>();
  const write = Promise.withResolvers<void>();
  const order: string[] = [];

  await using fixture = await setup({
    now: () => now,
    fetch: Object.assign(
      async () => {
        calls++;
        order.push(`read ${calls}`);

        return calls === 1 ? new Response("", { status: 503 }) : Response.json({ title: "fresh" });
      },
      { preconnect: fetch.preconnect },
    ),
    wait: async (delay) => {
      backoff.resolve(delay);
      await resumeRetry.promise;
      now += delay;
    },
  });

  const retryAuthorized = Promise.withResolvers<void>();
  let checks = 0;

  const read = fixture.client.readUncached(
    fixture.id,
    {
      path: "/user",
      authorize: async () => {
        if (++checks === 2) retryAuthorized.resolve();
      },
    },
    AbortSignal.timeout(5_000),
  );

  const delay = await backoff.promise;
  const token = await fixture.access.token(fixture.id);

  const mutation = mutationQueue(
    { prs: { client: fixture.client, accounts: fixture }, access: token },
    async (renew) => {
      preflight.resolve();
      order.push("preflight");
      await write.promise;
      await renew();
      order.push("write");
    },
  );

  try {
    expect(delay).toBe(2_000);
    await preflight.promise;
    resumeRetry.resolve();
    await retryAuthorized.promise;
    expect(calls).toBe(1);
    write.resolve();
    expect(await read).toEqual({ title: "fresh" });
    expect(order).toEqual(["read 1", "preflight", "write", "read 2"]);
  } finally {
    write.resolve();
    resumeRetry.resolve();
    await Promise.allSettled([read, mutation]);
  }
});

test("distinct identities share two slots, queued reads yield to a mutation, and cancelled waiters never run", async () => {
  await using fixture = await setup({});
  const { admission } = fixture.client;
  const signal = AbortSignal.timeout(5_000);
  const started = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const order: string[] = [];

  const active = started.map((gate, i) =>
    admission.use(fixture.run, String(i + 1), "interactive", signal, async () => {
      gate.resolve();
      await gates[i]!.promise;
    }),
  );

  await Promise.all(started.map((s) => s.promise));
  const third = Promise.withResolvers<void>();

  const thirdRead = admission.use(fixture.run, "3", "interactive", signal, async () => {
    order.push("third");
    third.resolve();
  });

  const queuedRead = admission.use(fixture.run, "1", "interactive", signal, async () => {
    order.push("read");
  });

  const mutation = admission.use(fixture.run, "1", "mutation", signal, async () => {
    order.push("mutation");
  });

  const cancel = new AbortController();

  const cancelled = admission.use(fixture.run, "1", "interactive", cancel.signal, async () => {
    order.push("cancelled");
  });

  cancel.abort();

  try {
    await expect(cancelled).rejects.toHaveProperty("name", "AbortError");
    expect(order).toEqual([]);
    gates[1]!.resolve();
    await third.promise;
    expect(order).toEqual(["third"]);
    gates[0]!.resolve();
    await Promise.all([...active, thirdRead, mutation, queuedRead]);
    expect(order).toEqual(["third", "mutation", "read"]);
  } finally {
    for (const gate of gates) gate.resolve();
    await Promise.allSettled([...active, thirdRead, mutation, queuedRead, cancelled]);
  }
});

test("a denial while a batch sibling is in flight withholds a buffered cache hit and preserves the successful sibling", async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let calls = 0;

  await using fixture = await setup({
    fetch: Object.assign(
      async () => {
        if (++calls === 1)
          return Response.json({ data: { r0: { databaseId: 1, nameWithOwner: "org/a", isPrivate: true } } });
        started.resolve();
        await finish.promise;

        return Response.json({
          data: { r0: { databaseId: 2, nameWithOwner: "org/b", isPrivate: true } },
          errors: [{ type: "FORBIDDEN", message: "unlocated upstream failure" }],
        });
      },
      { preconnect: fetch.preconnect },
    ),
  });

  const a = { repositoryId: "1", repositoryName: "org/a", authorize: async () => {} };
  const b = { repositoryId: "2", repositoryName: "org/b", authorize: async () => {} };

  const options = {
    accountId: fixture.id,
    accessRevision: 1n,
    scopeKey: "projects:visible",
    fields: "isPrivate",
    signal: AbortSignal.timeout(5_000),
  };

  const [first] = await fixture.client.readBatch({ ...options, repositories: [a] });

  if (!first?.ok) throw new Error("Missing first repository");
  const mixed = fixture.client.readBatch({ ...options, repositories: [a, b] });

  try {
    await started.promise;
    await fixture.client.invalidateRepository(fixture.id, a);
    finish.resolve();
    const [denied, allowed] = await mixed;
    expect(denied?.ok).toBe(false);

    if (!allowed?.ok) throw new Error("Lost an authorized sibling");
    expect(allowed.source.payload).toEqual({
      data: { repository: { databaseId: 2, nameWithOwner: "org/b", isPrivate: true } },
      errors: [{ type: "FIELD_UNAVAILABLE", path: [] }],
    });
    const { row } = await fixture.access.token(fixture.id);
    expect(await fixture.client.cached(row, first.source.key)).toBeUndefined();
    expect((await fixture.client.cached(row, allowed.source.key))?.payload).toEqual(allowed.source.payload);
    expect(calls).toBe(2);
  } finally {
    finish.resolve();
    await Promise.allSettled([mixed]);
  }
});

test("a GraphQL rate limit persists its cooldown and blocks the next call before dispatch", async () => {
  const now = Date.UTC(2026, 11, 4);
  const retryAt = now + 600_000;
  let calls = 0;

  await using fixture = await setup({
    now: () => now,
    fetch: Object.assign(
      async () => {
        calls++;

        return Response.json({
          data: { rateLimit: { cost: 3, remaining: 0, resetAt: new Date(retryAt).toISOString() } },
          errors: [{ type: "RATE_LIMITED" }],
        });
      },
      { preconnect: fetch.preconnect },
    ),
  });

  const read = () =>
    fixture.client.readUncached(fixture.id, { path: "/graphql", query: "{viewer{login}}" }, AbortSignal.timeout(5_000));

  await expect(read()).rejects.toMatchObject({ reason: "rate_limited", retryAt });
  await expect(read()).rejects.toMatchObject({ reason: "rate_limited" });
  expect(calls).toBe(1);
});

test("query complexity bisects four aliases and a repository denial only discards that slice", async () => {
  const calls: string[][] = [];

  await using fixture = await setup({
    fetch: Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const body = await new Request(input instanceof Request ? input.url : String(input), init).json();

        const request = Schema.decodeUnknownSync(
          Schema.Struct({
            query: Schema.String,
            variables: Schema.Record(Schema.String, Schema.String),
          }),
        )(body);

        const names = Object.entries(request.variables)
          .filter(([key]) => key.startsWith("name"))
          .map(([, value]) => value);

        calls.push(names);
        expect(request.query).toContain("rateLimit{cost remaining resetAt}");
        expect(request.query).not.toContain("private-repo");

        if (names.length === 4) return Response.json({ errors: [{ type: "MAX_NODE_LIMIT_EXCEEDED" }] });

        const data = Object.fromEntries(
          names.map((name, i) => [
            `r${i}`,
            name === "private-repo2"
              ? null
              : {
                  databaseId: Number(name.at(-1)),
                  nameWithOwner: `org/${name}`,
                  isPrivate: true,
                },
          ]),
        );

        return Response.json({
          data,
          ...(names.includes("private-repo2") && { errors: [{ type: "FORBIDDEN", path: ["r1"] }] }),
        });
      },
      { preconnect: fetch.preconnect },
    ),
  });

  const repositories = [1, 2, 3, 4].map((id) => ({
    repositoryId: String(id),
    repositoryName: `org/private-repo${id}`,
    authorize: async () => {},
  }));

  const results = await fixture.client.readBatch({
    accountId: fixture.id,
    accessRevision: 1n,
    scopeKey: "browse",
    fields: "isPrivate",
    repositories,
    signal: AbortSignal.timeout(5_000),
  });

  expect(calls).toEqual([
    ["private-repo1", "private-repo2", "private-repo3", "private-repo4"],
    ["private-repo1", "private-repo2"],
    ["private-repo3", "private-repo4"],
  ]);
  expect(results.map((result) => result.ok)).toEqual([true, false, true, true]);
  const { row } = await fixture.access.token(fixture.id);

  for (const [i, result] of results.entries()) {
    if (!result.ok) {
      expect(result.error).toMatchObject({ reason: "permission_denied" });
      continue;
    }

    const cached = await fixture.client.cached(row, result.source.key);
    expect(cached?.payload).toEqual({
      data: { repository: { databaseId: i + 1, nameWithOwner: `org/private-repo${i + 1}`, isPrivate: true } },
    });
  }
});

test("read saturation at both waiter limits still admits a mutation for a saturated identity", async () => {
  await using fixture = await setup({});
  const { admission } = fixture.client;
  const signal = AbortSignal.timeout(5_000);
  const started = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const release = Promise.withResolvers<void>();
  const readers = new AbortController();

  const active = started.map((gate, index) =>
    admission.use(fixture.run, String(index), "interactive", signal, async () => {
      gate.resolve();
      await release.promise;
    }),
  );

  await Promise.all(started.map((gate) => gate.promise));

  const reads = Promise.allSettled(
    Array.from({ length: 5 * 65 }, (_, i) =>
      admission.use(fixture.run, String(Math.floor(i / 65)), "background", readers.signal, async () => "read"),
    ),
  );

  const mutation = admission.use(fixture.run, "0", "mutation", signal, async () => "mutation");

  try {
    readers.abort();
    const results = await reads;
    expect(results.some((entry) => entry.status === "rejected" && entry.reason instanceof GitHubBusy)).toBe(true);
    release.resolve();
    expect(await mutation).toBe("mutation");
  } finally {
    release.resolve();
    readers.abort();
    await Promise.allSettled([...active, reads, mutation]);
  }
});
