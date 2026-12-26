import { ui } from "@canopy/contracts";

export type RpcPolicy = {
  routing: "localOnly" | "serveHere" | "forwardHome" | "workerSetting" | "customLocal" | "customHome";
  feedNudge: "none" | "delta" | "full";
} & ({ auth: "localServiceOnly"; acceptLinked: false } | { auth: "ownerUi"; acceptLinked: boolean });

// localOnly rejects qualified IDs; serveHere passes them to the local handler (drafts, mirror heads, plugin activity).
export const localOnly = { routing: "localOnly", feedNudge: "none", auth: "ownerUi", acceptLinked: false } as const;
export const serveHere = { ...localOnly, routing: "serveHere" } as const;
export const forwardHome = { ...localOnly, routing: "forwardHome", acceptLinked: true } as const;
export const workerSetting = { ...forwardHome, routing: "workerSetting" } as const;

// Custom handlers in routed.ts can call their underlying local or forwarded implementation.
export const customHome = { ...forwardHome, routing: "customHome" } as const;
export const customLocal = { ...localOnly, routing: "customLocal" } as const;
export const localServiceOnly = { ...localOnly, auth: "localServiceOnly" } as const;

type Methods = keyof typeof ui.GatewayService.method;

export function policyByMethod(policy: Record<Methods, RpcPolicy>) {
  return new Map(
    ui.GatewayService.methods.map((method) => {
      // SAFETY: localName is the generated method key for this descriptor; the table covers every key.
      return [method, policy[method.localName as Methods]] as const;
    }),
  );
}

export type CustomRoutes<P extends Record<string, RpcPolicy>> = {
  [K in keyof P]: P[K]["routing"] extends "customHome" | "customLocal" ? K : never;
}[keyof P];

export const poolPolicies = {
  poolGit: localOnly,
  getPoolConfiguration: localOnly,
  savePoolConfiguration: localOnly,
  savePoolTailscale: localOnly,
  checkPoolConfiguration: localOnly,
  deletePoolConfiguration: localOnly,
  testPoolWorker: localOnly,
  listWorkerPools: localOnly,
  saveWorkerPoolPolicy: localOnly,
  previewPoolWorkspace: localOnly,
  requestPoolWorker: localOnly,
  managePoolWorker: localOnly,
};

export const automationPolicies = {
  autoresearch: localOnly,
  listAutomations: localOnly,
  saveAutomation: localOnly,
  deleteAutomation: localOnly,
  runAutomation: localOnly,
  listAutomationScenarios: localOnly,
  saveAutomationScenarios: localOnly,
  listAutomationSamples: localOnly,
};

export const memoryPolicies = {
  listMemoryNotes: localOnly,
  updateMemoryNote: localOnly,
  deleteMemoryNote: localOnly,
  getMemoryHabits: localOnly,
  updateMemoryReflection: localOnly,
  resolveMemoryHabit: localOnly,
  resolveMemoryNoteSuggestion: localOnly,
};

export const importPolicies = {
  scanImport: localOnly,
  listImportCandidates: localOnly,
  startImport: localOnly,
  listImportRuns: localOnly,
  getImportRun: localOnly,
  cancelImportRun: localOnly,
  resumeImportRun: localOnly,
  undoImportRun: localOnly,
  continueImportedThread: localOnly,
  listImportLibrary: localOnly,
};
