import { fromJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { localId } from "./browser-control.svelte.ts";

async function resetBrowser(threadId: string, token: string, signal: AbortSignal) {
  const response = await fetch(`/api/threads/${encodeURIComponent(threadId)}/preview/reset`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    redirect: "error",
    body: JSON.stringify(token ? { token } : {}),
    signal: AbortSignal.any([signal, AbortSignal.timeout(token ? 40_000 : 10_000)]),
  });

  if (!response.ok) throw new Error("Browser reset unavailable");

  return fromJsonString(ui.ResetThreadBrowserResponseSchema, await response.text()).token;
}

/** One control dialog. A token belongs to one watch attempt and never enters the DOM or chat state. */
export class BrowserReset {
  constructor(private readonly threadId: string) {}

  #authorization: { scope: string; token: string } | undefined;
  #lifetime = new AbortController();
  offer = $state<"idle" | "checking" | "available" | "unavailable">("idle");
  confirming = $state(false);
  pending = $state(false);
  done = $state(false);
  failed = $state(false);

  dispose() {
    this.#lifetime.abort();
    this.#authorization = undefined;
  }

  probe(scope: string, required: boolean) {
    if (!scope || !localId(this.threadId) || this.pending || this.done) return;
    const controller = new AbortController();
    const { signal } = controller;

    this.offer = required ? "checking" : "idle";
    void resetBrowser(this.threadId, "", signal)
      .then((token) => {
        if (signal.aborted) return;

        if (token) {
          this.#authorization = { scope, token };
          this.offer = "available";
        } else if (required) this.offer = "unavailable";
      })
      .catch(() => {
        if (!signal.aborted && required) this.offer = "unavailable";
      });

    return () => {
      controller.abort();
      this.#authorization = undefined;
      this.offer = "idle";
      this.confirming = false;
    };
  }

  async confirm(scope: string) {
    const offer = this.#authorization;

    if (!this.confirming || !offer || scope !== offer.scope || this.pending) return;
    this.#authorization = undefined;
    this.offer = "idle";
    this.confirming = false;
    this.pending = true;
    const { signal } = this.#lifetime;

    try {
      const remaining = await resetBrowser(this.threadId, offer.token, signal);

      if (!signal.aborted) this.done = !remaining;
    } catch {
      // The worker can close Preview before the RPC settles. Only the RPC can confirm a reset.
    } finally {
      this.pending = false;
      this.failed = !this.done;
    }
  }
}
