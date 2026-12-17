import type { ui } from "@canopy/contracts";
import { ROUTINE_REQUEST_PREFIX, routineRequestIdentity } from "@canopy/domain/bot-chat";

export {
  defaultRoutineTask,
  defaultRoutineNotification,
  hasRoutineSource,
  type RoutineTiming,
  routineRequest,
  routineSource,
} from "@canopy/domain/bot-chat";

export async function routineRequestId(
  source: Pick<ui.Quote, "sourceThreadId" | "sourceItemId">,
  text: string,
  previousId: string,
) {
  const identity = routineRequestIdentity(source, text, previousId);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));

  return (
    ROUTINE_REQUEST_PREFIX + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
}
