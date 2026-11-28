/** Each field is a single argument, including an empty argument. The key keeps the field stable while typing. */
export interface ArgumentRow {
  key: number;
  value: string;
}

let nextKey = 0;

export const argumentRows = (args: readonly string[]): ArgumentRow[] =>
  args.map((value) => ({ key: ++nextKey, value }));

export interface AcpCommand {
  name: string;
  command: string;
  args: readonly string[];
  env?: readonly { name: string; value: string }[];
  /** Registry installs are local to the selected worker. */
  workerId?: string;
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
