import { expect, test } from "bun:test";
import { DailyPlan, planKey } from "../../apps/web/src/lib/features/today/plan.ts";
import { gatewayPreferencesScope } from "../../apps/web/src/lib/server/client-preferences.ts";

test("the daily plan reopens in order on the same desktop and carries only unfinished threads across local midnight", () => {
  const local = planKey(gatewayPreferencesScope("http://127.0.0.1:31001", "local"));
  const storage = new Map<string, string>();
  const evening = new Date(2026, 11, 31, 23, 58);
  const a = Bun.randomUUIDv7();
  const b = Bun.randomUUIDv7();
  const c = Bun.randomUUIDv7();
  const linked = a + "~1234567890abcdef";
  const plan = new DailyPlan(null, evening);
  plan.change({ action: "target", value: 1 });

  for (const id of [a, b, c, linked]) plan.change({ action: "add", id });
  plan.change({ action: "move", id: c, direction: -1 });
  plan.change({ action: "complete", id: a, done: true });
  plan.change({ action: "defer", id: linked });
  storage.set(local, plan.serialize());

  const reopened = planKey(gatewayPreferencesScope("http://127.0.0.1:31002", "local"));
  const remote = planKey(gatewayPreferencesScope("https://gateway.invalid", { fingerprint: "elsewhere" }));
  expect(storage.has(remote)).toBe(false);
  const raw = storage.get(reopened) ?? null;
  const restored = new DailyPlan(raw, evening);
  expect(restored.limit).toBe(1);
  expect(restored.entries).toEqual([
    { id: a, day: "2026-12-31", done: true },
    { id: c, day: "2026-12-31", done: false },
    { id: b, day: "2026-12-31", done: false },
    { id: linked, day: "2027-01-01", done: false },
  ]);

  const morning = new DailyPlan(raw, new Date(2027, 0, 1, 0, 1));
  expect(morning.entries).toEqual([linked, c, b].map((id) => ({ id, day: "2027-01-01", done: false })));
  morning.change({ action: "remove", id: c });
  expect(new DailyPlan(morning.serialize(), new Date(2027, 0, 4)).entries.map((entry) => entry.id)).toEqual([
    linked,
    b,
  ]);
});

test("restoring a damaged plan rejects invalid thread references and duplicate choices before metadata lookup", () => {
  const id = Bun.randomUUIDv7();
  const valid = { id, day: "2026-03-29", done: false };

  const raw = JSON.stringify({
    limit: -1,
    entries: [
      { ...valid, id: "../settings" },
      { ...valid, day: "2026-02-31" },
      { ...valid, done: "false" },
      valid,
      { ...valid, day: "2026-03-30" },
      null,
    ],
  });

  const restored = new DailyPlan(raw, new Date(2026, 2, 29, 0, 5));
  expect(restored.limit).toBe(3);
  expect(restored.entries).toEqual([valid]);
});
