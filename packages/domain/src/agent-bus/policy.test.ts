import { describe, expect, test } from "bun:test";
import { authorizeBusCall, DEFAULT_BUS_LIMITS, type BusFacts, type ThreadNode } from "./policy.ts";
import type { AgentBusCall } from "./tools.ts";

// Tree: root (level 0) -> a, b (level 1). Another tree of the same user: x (-> y). Another user's thread: z.
const node = (id: string, ancestorIds: string[], provider = "claude", rootId = "root", ownerId = "me"): ThreadNode => ({
  id,
  rootId,
  depth: ancestorIds.length,
  ancestorIds,
  ownerId,
  provider,
  instance: "native",
  archived: false,
});

const root = node("root", []);
const a = node("a", ["root"]);
const b = node("b", ["root"], "codex");
const x = node("x", [], "claude", "x");
const y = node("y", ["x"], "codex", "x");
const z = node("z", [], "codex", "z", "someone-else");
const all = new Map([root, a, b, x, y, z].map((n) => [n.id, n]));
const NOW = new Date("2026-11-01T12:00:00Z");

const facts = (caller: ThreadNode, extra: Partial<BusFacts> = {}): BusFacts => ({
  caller,
  callerHops: 0,
  targets: all,
  callerChildren: 0,
  activeInTree: 1,
  now: NOW,
  ...extra,
});

const reason = (call: AgentBusCall, f: BusFacts) => {
  const d = authorizeBusCall(call, f);

  return d.allowed ? "allowed" : d.reason;
};

test("switching the caller's worktree needs write access and reserves a hop only for a continuation", () => {
  const call: AgentBusCall = { tool: "switch_worktree", args: { branch: "alternate" } };
  const next: AgentBusCall = { ...call, args: { path: "/worktrees/alternate", continuation: "Keep working." } };
  const callerHops = DEFAULT_BUS_LIMITS.maxHops;

  for (const caller of [root, a]) {
    expect(reason(call, facts(caller, { callerPermissionMode: "read_only" }))).toContain("read only");
    expect(reason(call, facts({ ...caller, archived: true }))).toContain("archived");
    expect(authorizeBusCall(call, facts(caller, { callerHops }))).toEqual({ allowed: true });
    expect(authorizeBusCall(next, facts(caller, { callerHops: callerHops - 1 }))).toEqual({
      allowed: true,
      hops: callerHops,
    });
    expect(reason(next, facts(caller, { callerHops }))).toContain("limit");
  }
});

test("linking a PR stays local at the hop limit and refuses archived threads", () => {
  const call: AgentBusCall = { tool: "link_pull_request", args: { pull_request: "owner/repo#123" } };

  for (const caller of [root, a]) {
    expect(authorizeBusCall(call, facts(caller, { callerHops: DEFAULT_BUS_LIMITS.maxHops }))).toEqual({
      allowed: true,
    });
    expect(reason(call, facts({ ...caller, archived: true }))).toBe("this thread is archived");
  }
});

describe("subagent permissions", () => {
  const spawn = (permission_mode?: "read_only" | "ask" | "accept_edits" | "full_auto"): AgentBusCall => ({
    tool: "spawn_thread",
    args: permission_mode === undefined ? { title: "t", prompt: "p" } : { title: "t", prompt: "p", permission_mode },
  });

  test("a subagent may get the caller's permissions or narrower ones, never broader", () => {
    expect(reason(spawn("accept_edits"), facts(root, { callerPermissionMode: "accept_edits" }))).toBe("allowed");
    expect(reason(spawn("read_only"), facts(root, { callerPermissionMode: "accept_edits" }))).toBe("allowed");
    expect(reason(spawn("full_auto"), facts(root, { callerPermissionMode: "accept_edits" }))).toContain(
      "broader than yours",
    );
    expect(reason(spawn("ask"), facts(root, { callerPermissionMode: "read_only" }))).toContain("broader than yours");
    expect(reason(spawn("full_auto"), facts(root, { callerPermissionMode: "full_auto" }))).toBe("allowed");
  });

  test("without a known caller mode the ceiling is ask; omitted mode inherits", () => {
    expect(reason(spawn("accept_edits"), facts(root))).toContain("broader than yours");
    expect(reason(spawn(), facts(root, { callerPermissionMode: "read_only" }))).toBe("allowed");
  });
});

describe("two levels: main thread orchestrates, side threads work", () => {
  test("only the main thread can spawn; side threads are told to ask their parent", () => {
    const spawn: AgentBusCall = { tool: "spawn_thread", args: { title: "t", prompt: "p" } };
    expect(authorizeBusCall(spawn, facts(root))).toEqual({ allowed: true, hops: 1 });
    expect(reason(spawn, facts(a))).toContain("not available in side threads");
  });

  test("independent starts enforce caller access and hops without using side-thread quotas", () => {
    const call: AgentBusCall = { tool: "start_thread", args: { title: "Review", prompt: "Review the changes" } };

    expect(reason(call, facts(a))).toContain("not available in side threads");
    expect(reason(call, facts({ ...root, archived: true }))).toContain("archived");
    expect(reason(call, facts(root, { callerRestricted: true }))).toContain("Restricted");
    expect(
      reason(
        { ...call, args: { ...call.args, permission_mode: "ask" } },
        facts(root, { callerPermissionMode: "read_only" }),
      ),
    ).toContain("broader than yours");
    expect(
      authorizeBusCall(
        call,
        facts(root, {
          callerChildren: DEFAULT_BUS_LIMITS.maxChildrenPerThread,
          activeInTree: DEFAULT_BUS_LIMITS.maxActiveThreadsPerTree,
        }),
      ),
    ).toEqual({ allowed: true, hops: 1 });
    const lastHop = facts(root, { callerHops: DEFAULT_BUS_LIMITS.maxHops - 1 });
    expect(reason(call, lastHop)).toContain("limit");
    expect(reason({ ...call, args: { ...call.args, notify: false } }, lastHop)).toBe("allowed");
  });

  test("restricted threads may use the current agent catalog but cannot select placements", () => {
    const restricted = facts(root, { callerRestricted: true });

    expect(reason({ tool: "list_agents", args: {} }, restricted)).toBe("allowed");
    expect(reason({ tool: "list_agents", args: { project: "Project" } }, restricted)).toContain("restricted");
    expect(reason({ tool: "list_agents", args: { worker: "Worker" } }, restricted)).toContain("restricted");
  });

  test("side threads cannot interrupt, close or answer for others", () => {
    expect(reason({ tool: "interrupt_thread", args: { thread_id: "b" } }, facts(a))).toContain(
      "not available in side threads",
    );
    expect(reason({ tool: "list_interactions", args: {} }, facts(a))).toContain("not available in side threads");
  });

  test("main thread controls its side threads", () => {
    expect(reason({ tool: "interrupt_thread", args: { thread_id: "a" } }, facts(root))).toBe("allowed");
    expect(reason({ tool: "close_thread", args: { thread_id: "b" } }, facts(root))).toBe("allowed");
    expect(reason({ tool: "close_thread", args: { thread_id: "x" } }, facts(root))).toContain("not found");
  });

  test("spawn limits and fork provider", () => {
    const spawn = (fork?: boolean): AgentBusCall => ({
      tool: "spawn_thread",
      args: fork === undefined ? { title: "t", prompt: "p" } : { title: "t", prompt: "p", fork },
    });

    expect(reason(spawn(), facts(root, { callerChildren: DEFAULT_BUS_LIMITS.maxChildrenPerThread }))).toContain(
      "side thread limit",
    );
    expect(reason(spawn(), facts(root, { activeInTree: DEFAULT_BUS_LIMITS.maxActiveThreadsPerTree }))).toContain(
      "too many active",
    );
    expect(reason(spawn(true), facts(root, { spawnProvider: "codex" }))).toContain("fork keeps the provider");
    expect(reason(spawn(false), facts(root, { spawnProvider: "codex" }))).toBe("allowed");
    // The instance too: its history lives in the instance's home.
    expect(reason(spawn(true), facts(root, { spawnProvider: "claude", spawnInstance: "cliproxyapi" }))).toContain(
      "cannot fork into claude/cliproxyapi",
    );
    expect(reason(spawn(true), facts(root, { spawnProvider: "claude", spawnInstance: "native" }))).toBe("allowed");
  });
});

describe("communication: the tree, and any thread of the same owner like a human", () => {
  const send = (to: string): AgentBusCall => ({ tool: "send_message", args: { thread_id: to, prompt: "hi" } });

  test("parent, children and siblings are reachable; self is not", () => {
    expect(reason(send("a"), facts(root))).toBe("allowed"); // child
    expect(reason(send("root"), facts(a))).toBe("allowed"); // parent
    expect(reason(send("b"), facts(a))).toBe("allowed"); // sibling
    expect(reason(send("a"), facts(a))).toContain("itself");
    expect(reason({ tool: "read_thread", args: { thread_id: "b" } }, facts(a))).toBe("allowed");
  });

  test("messages and reads reach the owner's threads in other trees (main and side threads), from either level", () => {
    expect(authorizeBusCall(send("x"), facts(root))).toEqual({ allowed: true, hops: 1 });
    expect(reason(send("y"), facts(a))).toBe("allowed");
    expect(reason({ tool: "get_thread", args: { thread_id: "y" } }, facts(root))).toBe("allowed");
    expect(reason({ tool: "read_thread", args: { thread_id: "x" } }, facts(b))).toBe("allowed");
  });

  test("another owner's thread looks like a missing one, for every tool", () => {
    expect(reason(send("z"), facts(root))).toBe("thread z not found");
    expect(reason(send("missing"), facts(root))).toBe("thread missing not found");
    expect(reason({ tool: "get_thread", args: { thread_id: "z" } }, facts(root))).toBe("thread z not found");
    expect(reason({ tool: "read_thread", args: { thread_id: "z" } }, facts(a))).toBe("thread z not found");
    expect(reason({ tool: "wait_threads", args: { thread_ids: ["z"] } }, facts(root))).toContain("not found");
    expect(reason({ tool: "interrupt_thread", args: { thread_id: "z" } }, facts(root))).toContain("not found");
  });

  test("a direct independent start allows waiting but grants no control over the other tree", () => {
    const targets = new Map(all);
    targets.set(x.id, { ...x, startedByThreadId: root.id });
    targets.set(z.id, { ...z, startedByThreadId: root.id });
    const starter = facts(root, { targets });
    const wait = (...ids: string[]): AgentBusCall => ({ tool: "wait_threads", args: { thread_ids: ids } });

    expect(reason(wait("a", "x"), starter)).toBe("allowed");
    expect(reason(wait("a", "x"), facts(root))).toContain("not found in your thread tree");
    expect(reason(wait("x"), facts(a, { targets }))).toContain("not found");
    expect(reason(wait("x", "y"), starter)).toContain("not found");
    expect(reason(wait("x", "z"), starter)).toBe("thread z not found");
    expect(reason(wait("root"), starter)).toContain("itself");
    expect(reason({ tool: "interrupt_thread", args: { thread_id: "x" } }, starter)).toContain("not found");
    expect(reason({ tool: "close_thread", args: { thread_id: "x" } }, starter)).toContain("not found");
    expect(reason({ tool: "close_thread", args: { thread_id: "y" } }, facts(root))).toContain("not found");
    expect(
      reason({ tool: "schedule_wakeup", args: { prompt: "p", delay_seconds: 600, thread_id: "x" } }, starter),
    ).toContain("not found");
    const foreign = { id: "i1", threadId: "y", kind: "permission", routedTo: "parent", status: "pending" } as const;
    expect(
      reason(
        { tool: "answer_interaction", args: { request_id: "i1", response: "allow" } },
        facts(root, { interaction: foreign }),
      ),
    ).toContain("not found");
    expect(
      reason(
        { tool: "cancel_schedule", args: { schedule_id: "s1" } },
        facts(root, { schedule: { id: "s1", threadId: "x" } }),
      ),
    ).toContain("not found");
  });

  test("messages preserve hops across trees well beyond the former limit", () => {
    for (const callerHops of [7, 8, 100]) {
      for (const notify of [undefined, true, false]) {
        const message: AgentBusCall = {
          tool: "send_message",
          args: { thread_id: "x", prompt: "hi", ...(notify !== undefined && { notify }) },
        };

        expect(authorizeBusCall(message, facts(root, { callerHops }))).toEqual({
          allowed: true,
          hops: callerHops + 1,
        });
      }
    }
  });

  test("siblings can keep messaging after many agent turns", () => {
    expect(authorizeBusCall(send("b"), facts(a, { callerHops: 100 }))).toEqual({ allowed: true, hops: 101 });
  });

  test("the runaway guard reserves a report hop and allows a final quiet message", () => {
    const limit = DEFAULT_BUS_LIMITS.maxHops;
    const quiet: AgentBusCall = { tool: "send_message", args: { thread_id: "b", prompt: "again", notify: false } };
    expect(authorizeBusCall(quiet, facts(a, { callerHops: limit - 1 }))).toEqual({ allowed: true, hops: limit });
    const refusal = `This automated conversation reached its limit (${limit} steps). Send a new message to continue.`;
    expect(reason(quiet, facts(a, { callerHops: limit }))).toBe(refusal);
    expect(reason(send("b"), facts(a, { callerHops: limit - 1 }))).toBe(refusal);
    expect(authorizeBusCall(send("b"), facts(a, { callerHops: limit - 2 }))).toEqual({
      allowed: true,
      hops: limit - 1,
    });
  });

  test("archived threads cannot be messaged", () => {
    const archived = new Map(all).set("b", { ...b, archived: true });
    expect(reason(send("b"), facts(a, { targets: archived }))).toContain("archived");
  });
});

describe("interactions routed to the parent", () => {
  const answer = (response: "allow" | "deny" | "answer" | "cancel", answer_json?: string): AgentBusCall => ({
    tool: "answer_interaction",
    args: answer_json === undefined ? { request_id: "i1", response } : { request_id: "i1", response, answer_json },
  });

  const permission = { id: "i1", threadId: "a", kind: "permission", routedTo: "parent", status: "pending" } as const;

  test("the parent answers pending prompts of its side threads", () => {
    expect(reason(answer("allow"), facts(root, { interaction: permission }))).toBe("allowed");
    expect(reason(answer("deny"), facts(root, { interaction: permission }))).toBe("allowed");
  });

  test("not when routed to the user, already answered, or from another tree", () => {
    expect(reason(answer("allow"), facts(root, { interaction: { ...permission, routedTo: "human" } }))).toContain(
      "by the user",
    );
    expect(reason(answer("allow"), facts(root, { interaction: { ...permission, status: "allowed" } }))).toContain(
      "already",
    );
    expect(reason(answer("allow"), facts(root, { interaction: { ...permission, threadId: "x" } }))).toContain(
      "not found",
    );
    expect(reason(answer("allow"), facts(root))).toContain("not found");
  });

  test("response must fit the kind", () => {
    expect(reason(answer("answer", "{}"), facts(root, { interaction: permission }))).toContain("allow or deny");
    const question = { ...permission, kind: "question" } as const;
    expect(reason(answer("allow"), facts(root, { interaction: question }))).toContain("answer or cancel");
    expect(reason(answer("answer"), facts(root, { interaction: question }))).toContain("answer_json");
    expect(reason(answer("answer", '{"choice":"staging"}'), facts(root, { interaction: question }))).toBe("allowed");
  });
});

describe("schedules", () => {
  const wakeup = (args: Partial<Extract<AgentBusCall, { tool: "schedule_wakeup" }>["args"]>): AgentBusCall => ({
    tool: "schedule_wakeup",
    args: { prompt: "check CI", ...args },
  });

  const recurring = (args: Partial<Extract<AgentBusCall, { tool: "schedule_recurring" }>["args"]>): AgentBusCall => ({
    tool: "schedule_recurring",
    args: { prompt: "report", cron: "*/30 * * * *", max_runs: 10, ...args },
  });

  test("wake-up: own thread or a side thread of mine, exactly one time spec, within 7 days", () => {
    expect(authorizeBusCall(wakeup({ delay_seconds: 600 }), facts(a))).toEqual({ allowed: true, hops: 1 });
    expect(reason(wakeup({ delay_seconds: 600, thread_id: "a" }), facts(root))).toBe("allowed");
    expect(reason(wakeup({ delay_seconds: 600, thread_id: "b" }), facts(a))).toContain(
      "only control threads you spawned",
    );
    expect(reason(wakeup({}), facts(a))).toContain("exactly one");
    expect(reason(wakeup({ delay_seconds: 600, at: "2026-11-01T13:00:00Z" }), facts(a))).toContain("exactly one");
    expect(reason(wakeup({ at: "2026-11-01T13:00:00Z" }), facts(a))).toBe("allowed");
    expect(reason(wakeup({ at: "2026-11-20T13:00:00Z" }), facts(a))).toContain("7 days");
    expect(reason(wakeup({ at: "tomorrow" }), facts(a))).toContain("ISO 8601");
  });

  test("recurring: bounded, valid cron, minimum interval, known time zone", () => {
    expect(reason(recurring({}), facts(root))).toBe("allowed");
    expect(reason({ tool: "schedule_recurring", args: { prompt: "p", cron: "0 9 * * 1-5" } }, facts(root))).toContain(
      "until or max_runs",
    );
    expect(reason(recurring({ cron: "* * * * *" }), facts(root))).toContain("every minute");
    expect(reason(recurring({ cron: "*/2 * * * *" }), facts(root))).toContain("below 5 minutes");
    expect(reason(recurring({ cron: "0 9 * *" }), facts(root))).toContain("five fields");
    expect(reason(recurring({ timezone: "Mars/Olympus" }), facts(root))).toContain("unknown time zone");
    expect(reason(recurring({ timezone: "Europe/Warsaw" }), facts(root))).toBe("allowed");
    expect(reason(recurring({ max_runs: undefined, until: "2027-06-01T00:00:00Z" } as never), facts(root))).toContain(
      "within 30 days",
    );
  });

  test("per-thread schedule limit remains and long chains can schedule", () => {
    expect(
      reason(wakeup({ delay_seconds: 600 }), facts(a, { targetSchedules: DEFAULT_BUS_LIMITS.maxSchedulesPerThread })),
    ).toContain("schedule limit");
    expect(authorizeBusCall(wakeup({ delay_seconds: 600 }), facts(a, { callerHops: 100 }))).toEqual({
      allowed: true,
      hops: 101,
    });
  });

  test("cancel: own schedules and those of my side threads", () => {
    const cancel: AgentBusCall = { tool: "cancel_schedule", args: { schedule_id: "s1" } };
    expect(reason(cancel, facts(a, { schedule: { id: "s1", threadId: "a" } }))).toBe("allowed");
    expect(reason(cancel, facts(root, { schedule: { id: "s1", threadId: "a" } }))).toBe("allowed");
    expect(reason(cancel, facts(a, { schedule: { id: "s1", threadId: "b" } }))).toContain("not found");
  });
});
