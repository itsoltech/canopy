import { expect, test } from "bun:test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { promptShortcuts, promptGuidance } from "@canopy/domain/playful-prompts";
import { ui } from "@canopy/contracts";
import {
  commitCommand,
  groupContext,
  lineOnChange,
  usageContext,
  PlayfulMode,
  playfulPreference,
  promptEffect,
  previewShortcuts,
  promptTints,
} from "../src/playful.ts";

function profile(preference: string = playfulPreference.defaultValue) {
  const values = new Map<string, string>();
  const state = { preference, now: 1_000_000, roll: 0, blocked: false };

  function tab() {
    return new PlayfulMode(
      () => state.preference,
      () => {
        if (state.blocked) throw new Error("Storage unavailable");

        return {
          getItem: (key) => values.get(key) ?? null,
          setItem: (key, value) => values.set(key, value),
        };
      },
      () => state.now,
      () => state.roll,
    );
  }

  return { state, tab, values };
}

test("a fresh profile allows effects and copy, and opting out suppresses a pending Undo", () => {
  const { state, tab, values } = profile();
  const mode = tab();

  expect(mode.rewound("a")).toBe("You're fired");
  expect(mode.effect("swarm", true)).toBeFalse();
  expect(mode.effect("swarm", false)).toBeTrue();
  state.preference = "off";
  expect(mode.restored("a")).toBeUndefined();
  state.now += 3_600_000;
  const saved = new Map(values);
  expect(mode.line("model")).toBeUndefined();
  expect(tab().effect("swarm", false)).toBeFalse();
  expect(values).toEqual(saved);
  state.preference = playfulPreference.defaultValue;
  expect(mode.line("model")).toBe("This is way above my pay grade. Talk to him.");
  expect(mode.effect("swarm", false)).toBeTrue();
});

test("successful rolls throttle other views across tabs and rotate only when this line is eligible again", () => {
  const { state, tab } = profile();
  const first = tab();
  expect(first.line("thinking")).toBe("Cook mode");
  const second = tab();
  state.now += 299_999;
  expect(second.line("fork")).toBeUndefined();
  state.now++;
  expect(second.line("fork")).toBe("Swarm, hallucinate and have some fun");
  state.now += 1_499_999;
  expect(second.line("thinking")).toBeUndefined();
  state.now++;
  expect(first.line("thinking")).toBe("Mega cooking…");
  state.now += 1_800_000;
  expect(first.line("thinking")).toBe("Let it cook…");
});

test("a missed roll cannot be retried on every draft change, even without storage", () => {
  const { state, tab } = profile();
  state.blocked = true;
  const mode = tab();
  state.roll = 0.04;
  expect(mode.line("placeholder")).toBeUndefined();
  state.roll = 0;
  state.now += 59_999;
  expect(mode.line("placeholder")).toBeUndefined();
  state.now++;
  expect(mode.line("placeholder")).toBe("My job is to write slop prompts.");
  state.now += 300_000;
  expect(mode.line("placeholder")).toBeUndefined();
  expect(mode.line("commit")).toBe("Do the git thing");
});

test("typed triggers share a pause while a pending send preserves the exact prompt and original setting", () => {
  expect(promptEffect("Orchestrate", "!")).toBe("swarm");
  expect(promptEffect("please Swarm IT", "!")).toBe("swarm");
  expect(promptEffect("megacook", "")).toBe("heat");
  expect(promptEffect("Zerg  it", ".")).toBe("zerg");
  expect(promptEffect("megacook", "ing")).toBeUndefined();
  expect(promptEffect("żmegacook", "")).toBeUndefined();
  expect(promptEffect("zerg it later", "")).toBeUndefined();
  expect(commitCommand("!git commit -m 'keep me'")).toBeTrue();
  expect(commitCommand("explain !git commit")).toBeFalse();
  expect(commitCommand("!git commit-tree")).toBeFalse();

  const { state, tab } = profile();
  const mode = tab();
  expect(mode.line("placeholder")).toBeDefined();
  expect(mode.effect("swarm", false)).toBeTrue();
  state.now += 2999;
  expect(tab().effect("heat", false)).toBeFalse();
  state.now++;
  expect(mode.effect("heat", false)).toBeTrue();
  state.now += 116_999;
  expect(mode.effect("swarm", false)).toBeFalse();
  const text = "🍃 orchestrate, swarm it, zerg it, megacook, think harder!\r\n";

  const pending = toBinary(
    ui.SendMessageRequestSchema,
    create(ui.SendMessageRequestSchema, { text, playfulMode: mode.enabled }),
  );

  state.preference = "off";
  expect(mode.enabled).toBeFalse();
  expect(fromBinary(ui.SendMessageRequestSchema, pending)).toMatchObject({ text, playfulMode: true });
  state.preference = "on";
  state.now++;
  expect(mode.effect("swarm", false)).toBeTrue();
});

function tints(text: string) {
  return previewShortcuts(promptShortcuts(text)).flatMap((match) => [...promptTints(match, text)]);
}

test("thought phrases share one burst cooldown while keeping the full typed phrase highlighted", () => {
  const { state, tab } = profile();
  const mode = tab();
  const readyAt = state.now + 120_000;

  for (const phrase of [
    "ultrathink",
    "Ultra Think",
    "ultra-think",
    "think hard",
    "THINK HARDER",
    "think   even\tharder",
    "think very hard",
    "think really hard",
    "think deeply",
  ]) {
    const text = "💡 " + phrase + "!";
    const kind = promptEffect(text.slice(0, -1), "!");
    expect(kind).toBe("idea");
    expect(promptShortcuts(text).map(({ kind }) => kind)).toEqual(["ultrathink"]);
    const spans = tints(text);
    expect(spans.map(({ from, to }) => text.slice(from, to)).join("")).toBe(phrase);

    if (kind) expect(mode.effect(kind, false)).toBe(phrase === "ultrathink");
    state.now += 3000;
  }

  state.now = readyAt - 1;
  expect(mode.effect("idea", false)).toBeFalse();
  state.now++;
  expect(mode.effect("idea", false)).toBeTrue();
});

test("ordinary thinking, identifiers and longer words stay plain on both sides of the caret", () => {
  for (const text of [
    "think",
    "thinking",
    "rethink harder",
    "ultrathinking",
    "orchestrator",
    "reorchestrate",
    "orchestrated",
    "orchestrate()",
    "think hardest",
    "ultra\nthink",
    "my_ultrathink",
  ]) {
    expect(promptEffect(text, "")).toBeUndefined();
    expect(tints(text)).toHaveLength(0);
  }

  expect(promptEffect("think hard", "er")).toBeUndefined();
  expect(promptEffect("ultrathink", "_mode")).toBeUndefined();
});

test("Undo must match a displayed rewind, once and within fifteen seconds", () => {
  const { state, tab } = profile();
  const mode = tab();
  expect(mode.rewound("a")).toBe("You're fired");
  expect(mode.restored("b")).toBeUndefined();
  state.now += 14_999;
  expect(mode.restored("a")).toBe("No, you're rehired. Sorry.");
  expect(mode.restored("a")).toBeUndefined();
  expect(mode.rewound("b")).toBeUndefined();
  expect(mode.restored("b")).toBeUndefined();
  state.now += 3_600_000;
  expect(mode.rewound("c")).toBe("You're fired");
  state.now += 15_000;
  expect(mode.restored("c")).toBeUndefined();
});

test("the idle timer uses thread activity and yields to questions, pending handoffs and background work", () => {
  const { state, tab } = profile("off");
  const mode = tab();
  const thread = create(ui.ThreadSchema, { status: "idle", lastActivityAt: timestampFromMs(123_456) });
  expect(mode.idleSince(thread)).toBeUndefined();
  state.preference = "on";
  expect(mode.idleSince(thread)).toBe(123_456);
  expect(mode.idleSince({ ...thread, status: "running" })).toBeUndefined();
  expect(mode.idleSince({ ...thread, pendingInteractions: 1 })).toBeUndefined();
  expect(mode.idleSince({ ...thread, hasPendingRequests: true })).toBeUndefined();
  expect(mode.idleSince({ ...thread, policyPausedTurnId: "paused" })).toBeUndefined();
  expect(mode.idleSince({ ...thread, backgroundTasks: 2 })).toBeUndefined();
  expect(mode.idleSince(create(ui.ThreadSchema, { ...thread, pendingProviderSelection: {} }))).toBeUndefined();
});

test("the local load hint requires concurrent work on one home worker and yields to pending questions", () => {
  const agent = { state: "working", thread: { nodeId: "", workerId: "a" } };
  const remote = { state: "working", thread: { nodeId: "other", workerId: "a" } };
  const group = [agent, agent, agent];
  expect(groupContext([agent, agent])).toBe("smallGroup");
  expect(groupContext(group)).toBe("subagents");
  expect(groupContext([...group, remote])).toBe("subagents");
  expect(groupContext([...group, { state: "working", thread: { nodeId: "", workerId: "b" } }])).toBe("subagents");
  expect(groupContext([...group, agent])).toBe("parallel");
  expect(groupContext([...group, agent, { ...agent, state: "waiting" }])).toBeUndefined();
});

test("only switching from cost to a nonempty token total can spend a usage roll", () => {
  const cost = usageContext("cost", 123n);
  const ordinary = usageContext("tokens", 999_999n);
  const high = usageContext("tokens", 1_000_000n);
  expect(lineOnChange(undefined, cost)).toBeUndefined();
  expect(lineOnChange(undefined, high)).toBeUndefined();
  expect(lineOnChange(cost, usageContext("tokens", 0n))).toBeUndefined();
  expect(lineOnChange(cost, ordinary)).toBe("usage");
  expect(lineOnChange(ordinary, high)).toBeUndefined();
  expect(lineOnChange(high, cost)).toBeUndefined();
  expect(lineOnChange(cost, high)).toBe("highUsage");
});

test("subagent reactions require a rising threshold, never reconnect, completion or answering a question", () => {
  const agent = { state: "working", thread: { nodeId: "", workerId: "home" } };
  const small = groupContext([agent]);
  const three = groupContext([agent, agent, agent]);
  const four = groupContext([agent, agent, agent, agent]);
  const blocked = groupContext([agent, agent, agent, { ...agent, state: "waiting" }]);
  expect(lineOnChange(undefined, four)).toBeUndefined();
  expect(lineOnChange(small, three)).toBe("subagents");
  expect(lineOnChange(small, four)).toBe("parallel");
  expect(lineOnChange(three, four)).toBe("parallel");
  expect(lineOnChange(four, four)).toBeUndefined();
  expect(lineOnChange(four, three)).toBeUndefined();
  expect(lineOnChange(four, blocked)).toBeUndefined();
  expect(lineOnChange(blocked, four)).toBeUndefined();
});

test("previews and gradients follow UTF-16 offsets, ignoring literal text and chips even when phrases repeat", () => {
  const text = "🍃 `megacook` and “orchestrate”.\r\n\r\nSwArM\t  it! megacooking _megacook xzerg it\nmegacook, zerg it";
  expect(
    tints(text)
      .map(({ from, to }) => text.slice(from, to))
      .join(""),
  ).toBe("SwArM\t  itmegacookzerg it");
  const chip = text.indexOf("SwArM");
  const matches = promptShortcuts(text, [{ start: chip, end: chip + 10 }]);
  expect(matches.map(({ start, end }) => text.slice(start, end))).toEqual(["megacook", "zerg it"]);
  expect(tints("zerg it\u0301")).toHaveLength(0);
  expect(promptEffect("swarm it, MEGACOOK", "!")).toBe("heat");
  expect(promptEffect("zerg it", "\u0301")).toBeUndefined();
});

test("each shortcut previews its effective instruction and only the stronger parallel hint is delivered", () => {
  const text = "swarm it. swarm it, swarm it, megacook, Orchestrate. Ultra Think, think harder. ZERG IT.";
  const shortcuts = promptShortcuts(text);
  const visible = previewShortcuts(shortcuts);
  expect(visible.map(({ kind }) => kind)).toEqual([
    "swarm",
    "swarm",
    "swarm",
    "megacook",
    "orchestrate",
    "ultrathink",
    "zerg",
  ]);
  expect(visible[0]!.hint).toStartWith("Start every independent subtask");
  expect(visible[0]!.hint).toBe(visible.at(-1)!.hint);
  expect(visible[4]!.hint).toContain("Delegate clearly scoped tasks");
  expect(visible[5]!.hint).toContain("counterexamples");
  expect(promptGuidance(shortcuts)).toBe(
    [visible[4], visible[5], visible[6], visible[3]].map((item) => item!.hint).join(" "),
  );
});

test("a long paste bounds repeated highlights and leaves the next draft's budget intact", () => {
  const spans = tints("swarm it ".repeat(3000));
  expect(spans.length).toBeLessThanOrEqual(12);
  expect(spans.at(-1)?.to).toBe(26);
  expect(tints("swarm it").at(-1)?.to).toBe(8);
});
