import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JobAttempts, attemptView } from "@canopy/client-state/job-attempts";
import { Code, ConnectError } from "@connectrpc/connect";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import type { ScriptedTestGateway } from "./support/gateway.ts";
import { linkedRead, readFixture, readHead } from "./support/github-read.ts";

const linux = "Test (Linux, 24)";
const mac = "Test (macOS, 24)";
const root = "/repos/itsoltech/canopy";
const sensitive = "fixture-only";
const rejection = (cause: unknown) => ConnectError.from(cause).code;

function job(id: number, run_attempt: number, name: string, conclusion = "failure") {
  return {
    id,
    run_id: 123,
    run_attempt,
    name,
    head_sha: readHead,
    conclusion,
    status: "completed",
    html_url: "https://example.test/untrusted",
    check_run_url: `https://api.github.com${root}/check-runs/${id + 1000}`,
    started_at: "2026-11-10T12:00:00Z",
    completed_at: "2026-11-10T12:01:14Z",
  };
}

describe("GitHub Actions attempt history on a linked pull request", () => {
  const jobs = [
    job(1, 1, linux),
    job(2, 1, mac),
    job(3, 2, mac, "cancelled"),
    job(4, 3, linux),
    job(5, 3, mac),
    job(6, 4, linux, "success"),
    job(7, 1, "Build"),
    job(8, 1, "Build"),
  ];

  const requests: string[] = [];
  let latest = 2;
  let gw: ScriptedTestGateway;
  let pr: string;

  const fixture = readFixture(undefined, (request) => {
    const url = new URL(request.url);
    const path = url.pathname.slice(root.length);

    if (!path.startsWith("/actions/") && !path.startsWith("/check-runs/")) return;
    requests.push(path);

    if (path === "/actions/runs/123")
      return Response.json({
        id: 123,
        run_attempt: 4,
        head_sha: readHead,
        repository: { id: 777 },
        pull_requests: [{ number: 42 }],
      });

    if (path === "/actions/runs/123/jobs" && url.searchParams.get("filter") === "all")
      return Response.json({ total_count: jobs.length, jobs });

    if (path === "/actions/runs/456")
      return Response.json({
        id: 456,
        run_attempt: latest,
        head_sha: readHead,
        repository: { id: 777 },
        pull_requests: [{ number: 42 }],
      });

    if (path === "/actions/runs/456/jobs") {
      const first = url.searchParams.get("page") === "1";

      const batch = first
        ? Array.from({ length: 100 }, (_, i) => job(100 + i, 1, i ? `Other ${i}` : mac))
        : [job(200, 2, mac, "success")];

      return Response.json({ total_count: 101, jobs: batch.map((j) => ({ ...j, run_id: 456 })) });
    }

    const item = jobs.find((j) => path === `/actions/jobs/${j.id}`);

    if (item) return Response.json(item);

    if (path === "/check-runs/1001/annotations")
      return Response.json([
        { annotation_level: "warning", message: "Wrong annotation" },
        {
          annotation_level: "failure",
          message: `\u001b[31mMismatch\u001b[0m Authorization: Bearer ${sensitive}\nFurther details`,
        },
      ]);

    if (path.endsWith("/annotations"))
      return Response.json([{ annotation_level: "failure", message: "Process completed with exit code 1." }]);

    if (path === "/actions/jobs/4/logs")
      return new Response(
        `build started\n2026-11-10T12:00:00.002Z ##[error]Connection refused\nError: later\n${sensitive}`,
      );

    if (path === "/actions/jobs/2/logs") return new Response("", { status: 410 });

    if (path === "/actions/jobs/5/logs") return new Response("", { status: 403 });

    return Response.json({}, { status: 404 });
  });

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ github: fixture.options });
    ({ pr } = await linkedRead(gw, fixture));
  }, 60_000);

  afterAll(async () => {
    await gw?.close();
    await fixture.close();
  });

  const excerpt = (id: string, runAttempt: number) => ({
    kind: "first_error",
    pullRequestId: pr,
    headSha: readHead,
    resourceId: id,
    runId: "123",
    runAttempt,
  });

  test("pairs exact matrix jobs across partial reruns and reads only the selected evidence", async () => {
    const history = new JobAttempts(
      {
        list: (r) => gw.api.listPullRequestCheckJobs(r),
        error: (r) => gw.api.getPullRequestJobLog(r),
      },
      pr,
      readHead,
      "123",
      linux,
    );

    await history.load();
    const view = () => attemptView(history.read());
    expect(view().visible.map((j) => [j.attempt, j.state])).toEqual([
      [3, "failure"],
      [4, "success"],
    ]);
    expect(view().visible[0]?.attemptUrl).toBe("https://github.com/itsoltech/canopy/actions/runs/123/attempts/3");
    history.selectAttempt(0, "1");
    expect(view().visible.map((j) => j.id)).toEqual(["1", "6"]);
    expect(requests.some((p) => /\/(annotations|logs)$/.test(p))).toBe(false);

    await history.showError(view().visible[0]!);
    expect(history.read().evidence.get("1")?.text).toBe("Mismatch Authorization: Bearer [redacted]");
    expect(requests.filter((p) => p.endsWith("/annotations"))).toEqual(["/check-runs/1001/annotations"]);
    expect(requests.some((p) => p.endsWith("/logs"))).toBe(false);

    const other = await gw.api.getPullRequestJobLog(excerpt("4", 3));
    expect(other.firstError).toBe("Connection refused");
    expect(other.errorSource).toBe("log");
    expect(other.text).toBe("");
    expect(requests.filter((p) => p.endsWith("/logs"))).toEqual(["/actions/jobs/4/logs"]);
    history.selectJob(mac);
    expect(view().visible.map((j) => [j.attempt, j.state])).toEqual([
      [2, "cancelled"],
      [3, "failure"],
    ]);
    history.selectJob("Build");
    expect(view().ambiguous).toBe(true);
    expect(view().choose).toBe(false);
  });

  test("rejects a mismatched job, attempt or SHA before reading evidence and keeps full logs current-only", async () => {
    const valid = excerpt("1", 1);
    const before = requests.filter((p) => /\/(annotations|logs)$/.test(p));

    for (const request of [
      { ...valid, runId: "456" },
      { ...valid, runAttempt: 2 },
      { ...valid, headSha: "b".repeat(40) },
      { ...valid, kind: "" },
      excerpt("3", 2),
      excerpt("6", 4),
    ]) {
      expect(await gw.api.getPullRequestJobLog(request).catch(rejection)).toBe(Code.FailedPrecondition);
    }

    expect(requests.filter((p) => /\/(annotations|logs)$/.test(p))).toEqual(before);
  });

  test("binds a page to the same workflow attempt, SHA and history filter", async () => {
    const request = { pullRequestId: pr, kind: "attempts", headSha: readHead, resourceId: "456" };
    const first = await gw.api.listPullRequestCheckJobs(request);
    const next = { ...request, cursor: first.page!.nextCursor };
    expect(next.cursor).toBeTruthy();
    const second = await gw.api.listPullRequestCheckJobs(next);
    expect(second.jobs.map((j) => [j.id, j.attempt, j.name])).toEqual([["200", 2, mac]]);
    expect(second.page?.nextCursor).toBe("");

    for (const other of [{ kind: "" }, { headSha: "c".repeat(40) }, { resourceId: "123" }]) {
      expect(await gw.api.listPullRequestCheckJobs({ ...next, ...other }).catch(rejection)).toBe(
        Code.FailedPrecondition,
      );
    }

    latest = 3;
    expect(await gw.api.listPullRequestCheckJobs({ ...next, refresh: true }).catch(rejection)).toBe(
      Code.FailedPrecondition,
    );
    expect(requests.filter((p) => p === "/actions/runs/456/jobs")).toHaveLength(2);
  });

  test("distinguishes expired logs from denied access and drops earlier excerpts on denial", async () => {
    expect((await gw.api.getPullRequestJobLog(excerpt("2", 1))).errorSource).toBe("expired");

    const history = new JobAttempts(
      {
        list: (r) => gw.api.listPullRequestCheckJobs(r),
        error: (r) => gw.api.getPullRequestJobLog(r),
      },
      pr,
      readHead,
      "123",
      linux,
    );

    await history.load();
    await history.showError(history.read().jobs.find((j) => j.id === "4")!);
    expect(history.read().evidence.get("4")?.text).toBe("Connection refused");
    await history.showError(history.read().jobs.find((j) => j.id === "5")!);
    expect(history.read().evidence.get("5")?.label).toContain("GitHub denied access");
    expect(history.read().evidence.has("4")).toBe(false);
  });
});
