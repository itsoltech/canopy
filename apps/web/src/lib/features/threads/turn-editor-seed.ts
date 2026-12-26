import { goto } from "$app/navigation";
import { page } from "$app/state";
import { toast } from "#lib/shared/ui/toast.svelte.ts";

const paths = { bot: "/bots?create=custom", automation: "/automations?template=blank" };

type Editor = keyof typeof paths;

interface Seed {
  editor: Editor;
  scope: string;
  threadId: string;
  prompt: string;
}

let pending: Seed | undefined;

/** Keep private text out of both the URL and history state. Only the destination mounting during this
 * navigation can take it. Going back, reloading or switching gateways never reapplies the message. */
export async function openTurnEditor(seed: Seed) {
  if (pending || !seed.scope) return;
  pending = seed;

  try {
    await goto(paths[seed.editor]);
  } catch {
    toast("Could not open the editor. Try again.", { tone: "error" });
  } finally {
    if (pending === seed) pending = undefined;
  }
}

export function takeTurnMessage(editor: Editor, scope: string | undefined) {
  if (pending?.editor !== editor || pending.scope !== scope || page.url.pathname + page.url.search !== paths[editor])
    return;
  const { threadId, prompt } = pending;
  pending = undefined;

  return { threadId, prompt, scope };
}
