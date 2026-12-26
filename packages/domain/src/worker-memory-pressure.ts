import type { Command } from "@canopy/contracts";

export const WORKER_MEMORY_PRESSURE = "WORKER_MEMORY_PRESSURE";

/** Work that can start a harness or shell. Interrupts, interaction answers and cleanup stay available. */
export function startsWorkerWork(kind: Command["kind"]): boolean {
  switch (kind.case) {
    case "createThread":
    case "startTurn":
    case "prepareThreadProvider":
    case "setGoal":
    case "runBotTurn":
    case "rewindThread":
    case "generateText":
    case "evaluateResearch":
      return true;
    case "steerTurn":
      return kind.value.input?.shellCommand !== undefined;
    default:
      return false;
  }
}
