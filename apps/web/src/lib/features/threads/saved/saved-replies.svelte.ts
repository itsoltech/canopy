import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { SvelteSet } from "svelte/reactivity";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { queries, SharedRead } from "#lib/shared/queries.svelte.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { decode, encode } from "#lib/shared/wire.ts";

const path = "/api/threads/saved-replies";

export const savedReplies = new SharedRead(queries, "ListSavedReplies", async (signal) => {
  try {
    return decode(ui.ListSavedRepliesResponseSchema, await requestJson("GET", path, undefined, undefined, signal));
  } catch (error) {
    if (error instanceof HttpError && error.status === 426) return null;
    throw error;
  }
});

export function useSavedReplies() {
  const capabilities = useGatewayCapabilities();

  return () =>
    capabilities?.methods?.includes(savedReplies.key) && capabilities.methods.includes("SetSavedReply")
      ? savedReplies.snapshot
      : undefined;
}

type Target = Pick<ui.SavedReply, "threadId" | "turnId" | "itemId">;

const key = (target: Target) => JSON.stringify([target.threadId, target.turnId, target.itemId]);
const pending = new SvelteSet<string>();
export const savingReply = (target: Target) => pending.has(key(target));

export async function changeSavedReply(target: Target, reviewed?: ui.SavedReply) {
  const { threadId, turnId, itemId } = target;
  const id = key(target);

  if (pending.has(id)) return;
  pending.add(id);
  const schema = ui.SetSavedReplyRequestSchema;
  const message = create(schema, { threadId, turnId, itemId, id: reviewed?.id ?? "", saved: !reviewed });

  try {
    await requestJson("PUT", path, encode(schema, message));
    await savedReplies.reload();
  } catch {
    // The mutation may have succeeded even if its response didn't arrive.
    queries.invalidate(savedReplies.key);
    toast("Could not confirm the change. Check Review later and try again.", { tone: "error" });
  } finally {
    pending.delete(id);
  }
}
