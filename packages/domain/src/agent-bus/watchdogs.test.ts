import { describe, expect, test } from "bun:test";
import { Result } from "effect";
import {
  compileWatchdogMatcher,
  decodeAgentBusCall,
  StdoutStreamMatcher,
  watchdogNoteText,
  watchdogRegexProblem,
} from "../index.ts";

describe("process watchdog domain", () => {
  test("validates create_watchdog target exclusivity and trigger rules", () => {
    expect(Result.isFailure(decodeAgentBusCall("create_watchdog", "{}"))).toBe(true);
    expect(
      Result.isFailure(decodeAgentBusCall("create_watchdog", JSON.stringify({ task_id: "bg:1", command: "echo hi" }))),
    ).toBe(true);
    expect(
      Result.isFailure(decodeAgentBusCall("create_watchdog", JSON.stringify({ pid: 123, on: ["stdout_change"] }))),
    ).toBe(true);
    expect(
      Result.isFailure(
        decodeAgentBusCall("create_watchdog", JSON.stringify({ command: "echo hi", on: ["stdout_match"] })),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(
        decodeAgentBusCall("create_watchdog", JSON.stringify({ command: "echo hi", on: ["exit"], max_triggers: 3 })),
      ),
    ).toBe(true);

    const valid = decodeAgentBusCall(
      "create_watchdog",
      JSON.stringify({
        command: "bun test",
        pattern: "PASS",
        max_triggers: 3,
        cooldown_seconds: 5,
        prompt: "Inspect passing suite",
      }),
    );

    expect(Result.isSuccess(valid)).toBe(true);
  });

  test("rejects catastrophic backtracking regex patterns and backreferences", () => {
    expect(watchdogRegexProblem("(a+)+$")).toBeDefined();
    expect(watchdogRegexProblem("(foo|foobar)+")).toBeDefined();
    expect(watchdogRegexProblem("(\\w+)\\1")).toBeDefined();
    expect(watchdogRegexProblem("Epoch\\s+\\d+\\s+done")).toBeUndefined();
  });

  test("StdoutStreamMatcher matches patterns split across chunk boundaries and flushes trailing lines", () => {
    const matcher = new StdoutStreamMatcher(compileWatchdogMatcher("BUILD COMPLETE", "substring"), 128);
    expect(matcher.push("step 1\nBUIL").matchedLine).toBeUndefined();
    expect(matcher.push("D COMPLETE\nnext").matchedLine).toBe("BUILD COMPLETE");

    const trailing = new StdoutStreamMatcher(compileWatchdogMatcher("READY", "regex"), 128);
    expect(trailing.push("starting... ").matchedLine).toBeUndefined();
    expect(trailing.push("REA").matchedLine).toBeUndefined();
    expect(trailing.push("DY").matchedLine).toBe("starting... READY");
    expect(trailing.flush()).toBeUndefined();
  });

  test("watchdogNoteText formats wake-up details and reminder prompt", () => {
    const text = watchdogNoteText([
      {
        watchdogId: "01950000-0000-7000-8000-000000000001",
        label: "Training run",
        targetKind: "command",
        command: "python train.py",
        pid: 4242,
        event: "stdout_match",
        watching: true,
        matchedLine: "Epoch 10 val_loss=0.12",
        outputTail: "Epoch 9\nEpoch 10 val_loss=0.12\n",
        triggerCount: 1,
        maxTriggers: 5,
        prompt: "Evaluate checkpoint now.",
      },
    ]);

    expect(text).toContain("Training run");
    expect(text).toContain("Matched stdout");
    expect(text).toContain("Epoch 10 val_loss=0.12");
    expect(text).toContain("1/5 wakes used");
    expect(text).toContain("Evaluate checkpoint now.");
  });
});
