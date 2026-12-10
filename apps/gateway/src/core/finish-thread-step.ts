import { FinishProjectCheck } from "@canopy/contracts";
import { FINISH_CHECK_CAPABILITY } from "@canopy/domain/release/protocol";
import type { GatewayCore } from "./core.ts";
import { coreState, UnavailableError } from "./core-context.ts";
import { threadFinishCheckout } from "../finish-check/thread-source.ts";

/** The owner supplies the exact comparison in the original message. The model can only select that evidence ID. */
export async function completeThreadFinish(
  core: GatewayCore,
  owner: string,
  turnId: string,
  evidenceId: string,
  admit: () => Promise<void>,
) {
  const snapshot = () => core[coreState].actions.run(threadFinishCheckout(owner, turnId));
  const packet = await snapshot();

  if (!packet || evidenceId !== packet.step.id) return;
  const { workerId, cwd, step } = packet;
  const link = core.link.connections.get(workerId);

  if (!link?.hello.capabilities.includes(FINISH_CHECK_CAPABILITY)) return;

  const result = await link.sendAdmittedCommand(
    { case: "readGitPrContext", value: { repoPath: cwd, fresh: true, expectedHead: step.oid, finishCheck: step.kind } },
    5_000,
    `finish-head/${turnId}`,
    async () => {
      const current = await snapshot();

      if (packet.revision !== current?.revision || core.link.connections.get(workerId) !== link)
        throw new UnavailableError("Finish check checkout changed");
      await admit();
    },
  );

  const head = result.gitPrContext?.headOid;
  const passed = result.gitPrContext?.finishCheckPassed;

  if (!result.ok || passed === undefined || !head || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head)) return;

  if (step.kind !== FinishProjectCheck.COMPARE_HEAD)
    return head === step.oid ? `${step.label} ${passed ? "passed" : "failed"} at ${head}.` : undefined;

  return head === step.oid
    ? `Verified checkout HEAD at ${head}.`
    : `Checkout HEAD was ${head}. The requested revision was ${step.oid}.`;
}
