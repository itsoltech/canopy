import { Provider, type Command } from "@canopy/contracts";
import type { HostState } from "./host-state.ts";

function acpProfile(command: Command) {
  const { kind } = command;

  switch (kind.case) {
    case "startTurn":
    case "createThread":
    case "setGoal":
    case "rewindThread":
      return kind.value.thread?.providerProfileId;
    case "prepareThreadProvider":
      return kind.value.target?.providerProfileId;
    default:
      return undefined;
  }
}

/** Count scoped admissions before waiting for the installer so a turn and an update cannot pass one another. */
export class WorkerCliUsage {
  readonly #acp = new Map<string, number>();

  constructor(readonly state: HostState) {}

  begin(provider: Provider, command: Command) {
    const profile = provider === Provider.ACP ? acpProfile(command) : undefined;

    if (profile) this.state.cli.forgetIdleAcp(profile);

    if (provider === Provider.ACP) this.#acp.set(profile ?? "", (this.#acp.get(profile ?? "") ?? 0) + 1);
    this.state.admittingBy.set(provider, (this.state.admittingBy.get(provider) ?? 0) + 1);

    return profile;
  }

  end(provider: Provider, profile: string | undefined) {
    this.state.admittingBy.set(provider, (this.state.admittingBy.get(provider) ?? 1) - 1);

    if (provider !== Provider.ACP) return;
    const id = profile ?? "";
    const next = (this.#acp.get(id) ?? 1) - 1;

    if (next) this.#acp.set(id, next);
    else this.#acp.delete(id);
  }

  busy(provider: Provider, profile?: string) {
    const scoped = provider === Provider.ACP && profile;

    let count = scoped
      ? (this.#acp.get(profile) ?? 0) + (this.#acp.get("") ?? 0)
      : (this.state.admittingBy.get(provider) ?? 0);

    for (const key of this.state.running) {
      const threadId = key.split("/")[0] ?? "";

      if (this.state.threadProviders.get(threadId) !== provider) continue;
      const instance = this.state.threadInstances.get(threadId);

      if (!scoped || !instance || instance === "acp/" + profile) count++;
    }

    return count;
  }
}
