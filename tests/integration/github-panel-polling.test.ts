import { describe, expect, test, spyOn } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { SqlClient } from "effect/sql";
import { followPullRequestAfterChecks, watchPullRequest } from "../../apps/gateway/src/github/watch.ts";
import { eventually, startTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { linkedRead } from "./support/github-read.ts";
import { pollingFixture } from "./support/github-polling.ts";
import { PollingClock, measurePolling } from "./support/github-polling-clock.ts";

test("the thread PR list refreshes pending checks after merge and publishes their result", async () => {
  const fixture = pollingFixture();
  fixture.state.pr = "MERGED";
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const { thread } = await linkedRead(gw, fixture);
    const list = () => gw.api.listThreadPullRequests({ threadId: thread });
    const initial = await list();
    expect(initial.links[0]?.summary?.state).toBe("merged");
    expect(initial.links[0]?.summary?.checksState).toBe("pending");
    expect(initial.links[0]?.stale).toBe(false);

    fixture.state.running = false;
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE github_pr_cache SET expires_at='2000-01-01T00:00:00.000000Z'
          WHERE owner_user_id=${gw.userId} AND cache_key='summary:777:42'`,
      ),
    );

    const before = fixture.requests.length;
    await list();

    const updated = await eventually(
      () => gw.api.getThread({ threadId: thread }),
      (value) => value.thread?.newestPullRequest?.checksState === "success",
    );

    const expectedRevision = initial.revision + 1n;
    expect(updated.thread?.newestPullRequest?.checksState).toBe("success");
    expect(updated.thread?.pullRequestRevision).toBe(expectedRevision);
    const fresh = await list();
    expect(fresh.links[0]?.summary?.state).toBe("merged");
    expect(fresh.links[0]?.summary?.checksState).toBe("success");
    expect(fresh.revision).toBe(expectedRevision);
    expect(fixture.requests.slice(before).filter((request) => request.resource === "CanopyPullRequest")).toHaveLength(
      1,
    );
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 15_000);

describe.skipIf(!dockerAvailable)("visible PR polling request budget", () => {
  for (const state of ["running", "completed", "merged", "closed"])
    test(`${state}: conditional budget includes renewals and the maintenance sweep`, async () => {
      const fixture = pollingFixture();
      fixture.state.running = state === "running";
      fixture.state.pr = ["running", "completed"].includes(state) ? "OPEN" : state.toUpperCase();
      const clock = new PollingClock(fixture);
      const random = spyOn(Math, "random").mockReturnValue(0.5);
      const gw = await startTestGateway({ github: { ...fixture.options, wait: clock.wait } });

      try {
        const { pr } = await linkedRead(gw, fixture);
        clock.onWait = () => gw.core.github.accounts.background.tick();
        const result = await measurePolling(gw.core.github.accounts.prs, pr, clock);
        console.info("PR polling measurement", state, JSON.stringify(result));
        expect(clock.elapsed).toBe(300_000);
        expect(result.second.total).toBe(0);
        expect(result.idle.total).toBe(result.idle.conditional);
        expect(result.idle.total).toBe(result.idle.notModified);
        expect(result.idle.ok).toBe(0);
        expect(result.idle.endpoints["CanopyPullRequest"]).toBeUndefined();
        expect(result.idle.endpoints["CanopyChecks"]).toBeUndefined();
        expect(result.idle.endpoints["CanopyTimeline"]).toBeUndefined();

        const budget =
          new Map([
            ["running", 30],
            ["completed", 10],
          ]).get(state) ?? 0;

        expect(result.idle.total).toBeLessThanOrEqual(budget);
        const hiddenAt = fixture.requests.length;

        for (let minute = 0; minute < 5; minute++) {
          fixture.advance(60_000);
          await gw.core.github.accounts.background.tick();
        }

        expect(fixture.requests).toHaveLength(hiddenAt);
      } finally {
        await gw.close();
        await fixture.close();
        random.mockRestore();
      }
    }, 60_000);

  test("changed metadata invalidates pages, changed checks only reload checks, and manual refresh remains available", async () => {
    const fixture = pollingFixture();
    const clock = new PollingClock(fixture);
    const gw = await startTestGateway({ github: { ...fixture.options, wait: clock.wait } });

    try {
      const { pr } = await linkedRead(gw, fixture);
      const controller = new AbortController();

      const stream = watchPullRequest(
        gw.core.github.accounts.prs,
        create(github.WatchPullRequestRequestSchema, { pullRequestId: pr, visibility: "view" }),
        controller.signal,
      );

      await stream.next();
      const initial = fixture.requests.length;
      fixture.state.version++;
      fixture.advance(20_000);
      await gw.core.github.accounts.background.tick();
      const checks = (await stream.next()).value;
      expect(checks?.invalidated).toEqual(["checks"]);
      expect(checks?.snapshot?.summary?.checksState).toBe("pending");
      expect(checks?.snapshot?.summary?.checksCount).toBe(1);
      expect(fixture.requests.slice(initial).some((r) => r.resource === "CanopyChecks")).toBe(true);
      expect(fixture.requests.slice(initial).some((r) => r.resource === "CanopyPullRequest")).toBe(false);
      fixture.timelineVersion("changed");
      fixture.advance(60_000);
      await gw.core.github.accounts.background.tick();
      expect((await stream.next()).value?.invalidated).toContain("timeline");
      const before = fixture.requests.length;
      await gw.api.getPullRequest({ pullRequestId: pr, refresh: true });
      expect(fixture.requests.slice(before).some((r) => r.resource === "CanopyPullRequest")).toBe(true);
      controller.abort();
      await stream.return();
    } finally {
      await gw.close();
      await fixture.close();
    }
  }, 60_000);

  test("each slow tick detects comment edits and a forced timeline read bypasses a warm page", async () => {
    const fixture = pollingFixture();
    fixture.state.running = false;

    const gw = await startTestGateway({
      github: {
        ...fixture.options,
        fetch: Object.assign(
          async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
            const response = await fixture.options.fetch!(input, init);

            // Cache expiry starts after the response, not when its slow tick began.
            if (String(input).endsWith("/pulls/42")) fixture.advance(7000);

            return response;
          },
          { preconnect: fetch.preconnect },
        ),
        wait: async (ms, signal) => {
          signal.throwIfAborted();
          fixture.advance(Math.ceil(ms));
        },
      },
    });

    const controller = new AbortController();

    try {
      const { pr } = await linkedRead(gw, fixture);

      const stream = watchPullRequest(
        gw.core.github.accounts.prs,
        create(github.WatchPullRequestRequestSchema, { pullRequestId: pr, visibility: "panel" }),
        controller.signal,
      );

      await stream.next();

      for (const [index, edit] of ["checklist ticked", "final review"].entries()) {
        // Warm the timeline just before the edit, so its 60 s TTL cannot hide a stale response.
        fixture.advance(50_000);
        const before = await gw.api.listPullRequestTimeline({ pullRequestId: pr, refresh: true });
        fixture.timelineVersion(edit);
        fixture.state.updatedAt = `2026-11-10T12:0${index + 1}:00Z`;
        const started = fixture.requests.length;
        const editedAt = fixture.options.now!();
        const update = (await stream.next()).value;
        expect(update?.invalidated).toContain("timeline");
        expect(update?.invalidated).toContain("reviews");
        expect(fixture.options.now!() - editedAt).toBeLessThanOrEqual(30_000);
        const probes = fixture.requests.slice(started).filter((r) => r.resource.endsWith("/pulls/42"));
        expect(probes).toHaveLength(1);
        expect(probes[0]?.conditional).toBe(true);

        // Web/mobile invalidation uses refresh:true, which must reach GraphQL even with a warm cache.
        const timelineAt = fixture.requests.length;
        const after = await gw.api.listPullRequestTimeline({ pullRequestId: pr, refresh: true });
        expect(
          after.items.some((item) => item.content.case === "comment" && item.content.value.body.includes(edit)),
        ).toBe(true);
        expect(before.items.some((item) => item.content.value?.body.includes(edit))).toBe(false);
        expect(fixture.requests.slice(timelineAt).some((r) => r.resource === "CanopyTimeline")).toBe(true);
      }

      controller.abort();
      await stream.return();
    } finally {
      controller.abort();
      await gw.close();
      await fixture.close();
    }
  }, 60_000);

  test("legacy pending checks respect the server interval, then slow down and stop at merge", async () => {
    const fixture = pollingFixture();
    fixture.state.running = false;
    fixture.state.legacyRunning = true;
    fixture.state.pollInterval = 40;
    const gw = await startTestGateway({ github: fixture.options });
    const controller = new AbortController();

    try {
      const { pr } = await linkedRead(gw, fixture);

      const stream = watchPullRequest(
        gw.core.github.accounts.prs,
        create(github.WatchPullRequestRequestSchema, { pullRequestId: pr, visibility: "view" }),
        controller.signal,
      );

      await stream.next();
      const start = fixture.requests.length;
      fixture.advance(20_000);
      await gw.core.github.accounts.background.tick();
      expect(fixture.requests).toHaveLength(start);
      fixture.advance(21_000);
      await Promise.all([gw.core.github.accounts.background.tick(), gw.core.github.accounts.background.tick()]);
      expect(fixture.requests.slice(start).map((r) => r.resource)).toEqual([
        `/repos/itsoltech/canopy/commits/${fixture.state.head}/status`,
      ]);
      fixture.state.legacyRunning = false;
      fixture.advance(41_000);
      await gw.core.github.accounts.background.tick();
      const completed = fixture.requests.length;
      fixture.advance(20_000);
      await gw.core.github.accounts.background.tick();
      expect(fixture.requests).toHaveLength(completed);
      fixture.state.pr = "MERGED";
      fixture.state.updatedAt = "2026-11-10T12:02:00Z";
      await gw.api.getPullRequest({ pullRequestId: pr, refresh: true });
      await gw.core.github.accounts.background.tick();
      const merged = fixture.requests.length;
      fixture.advance(600_000);
      await gw.core.github.accounts.background.tick();
      expect(fixture.requests).toHaveLength(merged);
      controller.abort();
      await stream.return();
    } finally {
      controller.abort();
      await gw.close();
      await fixture.close();
    }
  }, 60_000);

  test("keeps a short metadata follow-up after CI passes so auto-merge reaches the overview", async () => {
    const fixture = pollingFixture();
    fixture.state.running = false;
    const random = spyOn(Math, "random").mockReturnValue(0);
    const gw = await startTestGateway({ github: fixture.options });

    try {
      const { pr, thread } = await linkedRead(gw, fixture);
      await followPullRequestAfterChecks(gw.core.github.accounts.prs, pr);
      const afterInitialFollowUp = fixture.requests.length;

      fixture.state.pr = "MERGED";
      fixture.state.updatedAt = "2026-11-10T12:03:00Z";
      fixture.advance(10_000);
      await gw.core.github.accounts.background.tick();

      expect(fixture.requests.slice(afterInitialFollowUp).map((request) => request.resource)).toEqual([
        `/repos/itsoltech/canopy/pulls/42`,
        "CanopyPullRequest",
      ]);
      expect((await gw.api.listThreadPullRequests({ threadId: thread })).links[0]!.summary?.state).toBe("merged");
    } finally {
      await gw.close();
      await fixture.close();
      random.mockRestore();
    }
  }, 60_000);

  test("hiding the last observer aborts a probe and starts no following requests", async () => {
    const fixture = pollingFixture();
    const upstream = fixture.options.fetch;
    const controller = new AbortController();
    let stopOnProbe = false;

    const transport: typeof fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);

        if (stopOnProbe && new URL(request.url).pathname.endsWith("/check-runs")) controller.abort();

        return upstream(request.url, init);
      },
      { preconnect: fetch.preconnect },
    );

    const gw = await startTestGateway({ github: { ...fixture.options, fetch: transport } });

    try {
      const { pr } = await linkedRead(gw, fixture);
      stopOnProbe = true;

      const stream = watchPullRequest(
        gw.core.github.accounts.prs,
        create(github.WatchPullRequestRequestSchema, { pullRequestId: pr, visibility: "view" }),
        controller.signal,
      );

      expect((await stream.next()).done).toBe(true);
      const hidden = fixture.requests.length;
      fixture.advance(300_000);
      await gw.core.github.accounts.background.tick();
      expect(fixture.requests).toHaveLength(hidden);
      expect(fixture.requests.some((r) => r.resource.endsWith("/status"))).toBe(false);
      await stream.return();
    } finally {
      controller.abort();
      await gw.close();
      await fixture.close();
    }
  }, 60_000);
});
