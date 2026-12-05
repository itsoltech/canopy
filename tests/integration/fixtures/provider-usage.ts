import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { JsonObject } from "@canopy/domain";

export const usageReset = 2_000_000_000;

/** The filesystem and the provider's command output independently witness the action that preceded a limit. */
export function completeLedgerCommand(
  cwd: string,
  threadId: string,
  turnId: string,
  notify: (method: string, params: JsonObject) => void,
) {
  const receipt = `receipt-${crypto.randomUUID()}`;

  const item = {
    id: `append-${turnId}`,
    type: "commandExecution",
    cwd,
    command: "append-receipt ledger.txt",
    source: "agent",
    processId: null,
    commandActions: [],
    status: "inProgress",
    aggregatedOutput: "",
    exitCode: null,
    durationMs: null,
  };

  notify("item/started", { threadId, turnId, item });
  appendFileSync(join(cwd, "ledger.txt"), receipt + "\n");
  notify("item/completed", {
    threadId,
    turnId,
    item: { ...item, status: "completed", aggregatedOutput: receipt, exitCode: 0, durationMs: 1 },
  });
}

export function usageProbe(text: string): string {
  const current = text.split("\n\nCurrent input:\n").at(-1) ?? text;

  const message = current.split("\n\nMessage:\n").at(-1) ?? current;

  return message.match(/^(?:Owner message ID: [\da-f-]+\n\n)?(LIMIT:[^\n]+)/)?.[1] ?? "";
}

export function codexLimits(percent: number): JsonObject {
  return {
    limitId: "codex",
    limitName: null,
    normalModelSlug: null,
    primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: usageReset },
    secondary: { usedPercent: percent, windowDurationMins: 10080, resetsAt: usageReset },
    credits: { hasCredits: true, unlimited: false, balance: "123" },
    individualLimit: null,
    spendControlReached: null,
    planType: "plus",
    rateLimitReachedType: null,
  };
}

export async function claudeLimits(
  text: string,
  sessionId: string,
  send: (value: JsonObject) => void,
): Promise<boolean> {
  text = usageProbe(text);

  if (!text) return false;
  const gate = process.env["USAGE_GATE_URL"];

  if (gate) {
    const response = await fetch(gate, { method: "POST", body: text });

    if (!response.ok) throw new Error("usage fixture gate rejected input");
  }

  const rejected = text === "LIMIT:reached";
  send({
    type: "rate_limit_event",
    session_id: sessionId,
    uuid: crypto.randomUUID(),
    rate_limit_info: {
      status: rejected ? "rejected" : "allowed_warning",
      rateLimitType: "seven_day",
      utilization: rejected ? 1 : 0.92,
      resetsAt: usageReset,
      isUsingOverage: text === "LIMIT:credits",
      overageEnabled: true,
    },
  });

  if (text === "LIMIT:credits")
    send({
      type: "system",
      subtype: "notification",
      session_id: sessionId,
      uuid: crypto.randomUUID(),
      key: "usage-transition",
      priority: "high",
      text: "Now using extra usage",
    });

  if (!rejected) return false;
  send({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    errors: ["You've hit your weekly limit"],
    usage: {},
    session_id: sessionId,
  });

  return true;
}
