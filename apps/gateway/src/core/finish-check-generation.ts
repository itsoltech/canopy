import { createHash } from "node:crypto";
import type { Provider } from "@canopy/contracts";
import { FINISH_CHECK_CAPABILITY } from "@canopy/domain/release/protocol";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import { generationWorker } from "../finish-check/worker.ts";
import { accountGeneration } from "../usage/generation.ts";
import { coreState, UnavailableError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

interface FinishGeneration {
  attemptId: string;
  workerId: string;
  provider: Provider;
  profileId: string;
  model: string;
  effort?: string;
  prompt: string;
  deadlineMs: number;
}

/** Never substitute another instance or worker for the one authorized to see the source. */
export async function generateFinishCheck(core: GatewayCore, request: FinishGeneration, admit: () => Promise<void>) {
  const { workerId, provider, profileId, model, prompt } = request;
  const connection = core.link.connections.get(workerId);
  const deadlineMs = Math.min(request.deadlineMs, Date.now() + 30_000);
  const remaining = deadlineMs - Date.now();

  if (
    !connection?.hello.capabilities.includes(FINISH_CHECK_CAPABILITY) ||
    !supportsIsolatedRuns(provider) ||
    !request.attemptId ||
    !model ||
    !profileId ||
    !Number.isSafeInteger(remaining) ||
    remaining <= 0
  )
    throw new UnavailableError("Finish check worker unavailable");

  const { runtime, userId } = core[coreState].options;
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const attempt = hash(JSON.stringify([userId, workerId, request.attemptId]));
  const commandId = `finish-check/${attempt}/${hash(JSON.stringify([provider, profileId, model, request.effort ?? "", prompt]))}`;
  const worker = { id: workerId, name: "" };

  const result = await connection.sendAdmittedCommand(
    {
      case: "generateText",
      value: {
        provider,
        profileId,
        model,
        effort: request.effort ?? "",
        prompt,
        finishCheckDeadlineMs: BigInt(deadlineMs),
      },
    },
    remaining,
    commandId,
    async () => {
      const current = await core[coreState].actions.run(generationWorker(userId, workerId, provider, profileId));

      if (!current) throw new UnavailableError("Finish check profile unavailable");
      worker.name = current.name;
      await admit();

      if (Date.now() >= deadlineMs || core.link.connections.get(workerId) !== connection)
        throw new UnavailableError("Finish check admission expired");
    },
  );

  await accountGeneration(runtime, userId, provider, model, result, worker);

  return result;
}
