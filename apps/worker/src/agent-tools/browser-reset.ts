import { create, equals } from "@bufbuild/protobuf";
import { AgentTool, AgentToolOutputSchema, RunAgentToolSchema, type RunAgentTool } from "@canopy/contracts";
import { isUuid } from "@canopy/domain/humanize";
import type { BrowserHandoffs } from "./browser-handoff.ts";
import type { BrowserLaunches } from "./browser-launches.ts";
import { closeBrowserSession } from "./cleanup.ts";
import type { AgentToolProbe } from "./probe.ts";

const expired = () => new Error("The browser changed. Check Browser Preview before resetting it.");

/** Issued only for protected sessions on this worker. Never persist or replay owner confirmations. */
export class BrowserResets {
  readonly #offers = new Map<string, { token: string; until: number }>();
  readonly active = new Set<string>();

  invalidate(session: string) {
    this.#offers.delete(session);
  }

  offer(session: string) {
    const now = performance.now();

    for (const [id, offer] of this.#offers) if (offer.until <= now) this.invalidate(id);

    const previous = this.#offers.get(session);

    // A freshly opened confirmation should still give the owner time to save work.
    if (previous && previous.until - now >= 60_000) return previous.token;
    const token = crypto.randomUUID();
    this.#offers.set(session, { token, until: now + 120_000 });

    return token;
  }

  async confirm(session: string, token: string, work: () => Promise<void>) {
    const offer = this.#offers.get(session);

    if (offer?.token !== token || offer.until <= performance.now() || this.active.has(session)) throw expired();
    this.invalidate(session);
    this.active.add(session);

    try {
      await work();
    } finally {
      this.active.delete(session);
    }
  }
}

export async function resetBrowser(
  command: RunAgentTool,
  handoffs: BrowserHandoffs,
  launches: BrowserLaunches,
  probe: AgentToolProbe,
) {
  const { session, operation, value } = command;
  const expected = create(RunAgentToolSchema, { tool: AgentTool.BROWSER, session, operation: "reset-browser", value });

  if (!isUuid(session) || (value && !isUuid(value)) || !equals(RunAgentToolSchema, command, expected)) throw expired();

  const text = await handoffs.reset(session, value, async () => {
    await closeBrowserSession(probe, session);
    launches.forget(session);
  });

  return create(AgentToolOutputSchema, { operation, text });
}
