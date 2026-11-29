/** Each field is a single argument, including an empty argument. The key keeps the field stable while typing. */
export interface ArgumentRow {
  key: number;
  value: string;
}

let nextKey = 0;

export const argumentRows = (args: readonly string[]): ArgumentRow[] =>
  args.map((value) => ({ key: ++nextKey, value }));

export interface AcpCommand {
  /** Presentation only. The gateway derives the saved identity from the worker configuration. */
  id?: string;
  name: string;
  command: string;
  args: readonly string[];
  env?: readonly { name: string; value: string }[];
  /** Registry installs are local to the selected worker. */
  workerId?: string;
}

/** A name search can return other bridges. A preset offers only its preferred registry IDs, in order. */
export async function registryAgentsForPreset<T extends { id: string }>(
  ids: readonly string[],
  list: (query: string) => Promise<T[]>,
): Promise<T[]> {
  for (const id of ids) {
    const match = (await list(id)).find((agent) => agent.id === id);

    if (match) return [match];
  }

  return [];
}

export const canAssignAcp = (worker: { owned: boolean; nodeId: string }): boolean => worker.owned && !worker.nodeId;

export const canInstallAcp = (worker: {
  owned: boolean;
  nodeId: string;
  online: boolean;
  acpAgents: boolean;
}): boolean => canAssignAcp(worker) && worker.online && worker.acpAgents;

export const acpAskDescription = "Ask when the agent requests approval.";
export const acpFullAccessDescription = "Automatically approve one-time requests from this agent.";

export const acpFullAccessConfirmation =
  "Canopy automatically approves one-time requests from this agent. The agent and its local settings decide when to ask.";

export const acpScheduledFullAccessConfirmation = `${acpFullAccessConfirmation} This applies to every scheduled run.`;

export const acpArgumentsDescription = "Each row passes one argument exactly as typed.";
