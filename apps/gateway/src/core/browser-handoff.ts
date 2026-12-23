import { hkdfSync } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { ui, type AgentPreviewEvent, type AgentPreviewInput } from "@canopy/contracts";
import { parseObject } from "@canopy/domain/json";
import { AGENT_BROWSER_HANDOFF_CAPABILITY, AGENT_BROWSER_MASKS_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { coreRun } from "./core-broadcast.ts";
import { coreState } from "./core-context.ts";
import { coreAnswer } from "./core-interactions.ts";
import type { GatewayCore } from "./core.ts";

export function browserQuestion(interaction: ui.Interaction): boolean {
  return (
    interaction.toolName === "ask_user" &&
    interaction.asynchronous &&
    interaction.routedTo === "human" &&
    parseObject(interaction.requestJson)["browser_handoff"] === true
  );
}

/** Shared only by the owner takeover and the same thread's authorized snapshot. */
export function browserMaskKey(core: GatewayCore, workerId: string, threadId: string) {
  const { browserMaskRoot, userId } = core[coreState].options;

  if (!browserMaskRoot) return;
  const scope = JSON.stringify([userId, workerId, threadId]);

  return new Uint8Array(hkdfSync("sha256", browserMaskRoot, "canopy/browser-masks/v1", scope, 32));
}

/** One live preview. Neither a client-side dialog nor closing the stream can answer a question. */
export class BrowserHandoff {
  #phase: "opening" | "active" | "returning" = "opening";

  constructor(
    readonly id: string,
    readonly threadId: string,
    private readonly capabilities: readonly string[],
  ) {
    if (!capabilities.includes(AGENT_BROWSER_HANDOFF_CAPABILITY))
      throw new ConnectError("Update this worker to take control of the browser.", Code.Unimplemented);
  }

  // A new request or a manual takeover can recover the same thread on the same worker.
  maskKey(core: GatewayCore, workerId: string) {
    if (this.capabilities.includes(AGENT_BROWSER_MASKS_CAPABILITY))
      return browserMaskKey(core, workerId, this.threadId);

    return undefined;
  }

  async authorize(core: GatewayCore) {
    if (this.id === "manual") return;
    const [question] = await coreRun(core, (s) => s.pendingInteractions(this.threadId, [this.id]));

    if (!question || !browserQuestion(question))
      throw new ConnectError("This browser request is no longer available.", Code.FailedPrecondition);
  }

  accept(event: AgentPreviewEvent) {
    if (event.browserHandoffId && event.browserHandoffId !== this.id) return false;

    if (event.browserReturned)
      return event.state === "closed" && this.#phase === "returning" && event.browserHandoffId === this.id;

    if (event.state === "return-blocked") {
      if (this.#phase !== "returning" || event.browserHandoffId !== this.id) return false;
      this.#phase = "active";
    }

    if (event.state === "frame" || event.state === "ready") {
      if (event.browserHandoffId !== this.id) return false;

      if (this.#phase === "opening") this.#phase = "active";
    }

    return true;
  }

  input(inputs: readonly AgentPreviewInput[]) {
    if (this.#phase !== "active")
      throw new ConnectError("Wait for the browser to confirm control.", Code.FailedPrecondition);

    if (inputs[0]?.kind === "return-browser") this.#phase = "returning";
  }

  async resume(core: GatewayCore) {
    if (this.id === "manual") return;
    const { userId } = core[coreState].options;

    await coreAnswer(
      core,
      { userId, browserReturn: true },
      create(ui.AnswerInteractionRequestSchema, {
        requestId: this.id,
      }),
    );
  }
}
