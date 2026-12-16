import { bots } from "@canopy/contracts";
import { onMount } from "svelte";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";
import { localBot, type VaultChange } from "./vault.ts";

const changed = "personal-vault-changed";

/** One instance per keyed dialog or card. The gateway returns only entry metadata. */
export class Vault {
  data = $state.raw<bots.PersonalVault>();
  busy = $state("");
  loading = $state(false);
  error = $state("");
  #read?: AbortController;
  #closed = false;
  readonly #path: string;

  constructor(
    readonly botId: string,
    readonly requestId = "",
  ) {
    this.#path = `/api/bots/${encodeURIComponent(botId)}/vault`;

    onMount(() => {
      const refresh = () => {
        if (!document.hidden && !this.loading) void this.load();
      };

      const update = () => void this.load();
      refresh();
      window.addEventListener("focus", refresh);
      document.addEventListener("visibilitychange", refresh);
      window.addEventListener(changed, update);

      return () => {
        this.#closed = true;
        this.#read?.abort();
        window.removeEventListener("focus", refresh);
        document.removeEventListener("visibilitychange", refresh);
        window.removeEventListener(changed, update);
      };
    });
  }

  #receive(data: bots.PersonalVault) {
    if (this.requestId ? data.request?.botId !== this.botId || data.request.id !== this.requestId : data.request)
      throw new Error("Vault request mismatch");

    this.data = data;
  }

  async load() {
    if (this.busy || this.#closed || !localBot(this.botId)) return;
    this.#read?.abort();
    const controller = new AbortController();
    this.#read = controller;
    this.loading = true;
    const search = this.requestId ? `?requestId=${encodeURIComponent(this.requestId)}` : "";

    try {
      const response = await requestJson("GET", this.#path + search, undefined, undefined, controller.signal);

      if (!controller.signal.aborted) {
        this.#receive(decode(bots.PersonalVaultSchema, response));
        this.error = "";
      }
    } catch {
      if (!controller.signal.aborted) {
        this.data = undefined;
        this.error = "Could not load the vault. Check the connection and try again.";
      }
    } finally {
      if (!controller.signal.aborted) this.loading = false;
    }
  }

  // Paging history must never replace the vault's current entries or permissions.
  async olderActivity(cursor: string, signal: AbortSignal) {
    if (this.#closed || this.requestId || !localBot(this.botId) || !cursor)
      throw new Error("Vault history unavailable");

    const path = this.#path + "?activityCursor=" + encodeURIComponent(cursor);
    const response = await requestJson("GET", path, undefined, undefined, signal);
    const { activity, nextActivityCursor } = decode(bots.PersonalVaultSchema, response);

    return { activity, nextActivityCursor };
  }

  async update(change: VaultChange) {
    if (!this.data || this.#closed || this.disabled) return false;
    this.busy = change.action;
    this.error = "";

    try {
      const body = this.requestId ? { ...change, requestId: this.requestId } : change;
      const posted = requestJson("POST", this.#path, body);

      // requestJson serializes the payload before its first await.
      if ("values" in change) {
        for (const key of Object.keys(change.values)) delete change.values[key];
      }

      const response = await posted;

      if (!this.#closed) this.#receive(decode(bots.PersonalVaultSchema, response));

      // Other cards may offer the new entry, or reflect access revoked from the management dialog.
      window.dispatchEvent(new Event(changed));

      return true;
    } catch {
      this.error = "Canopy couldn’t confirm the change. Check the vault before trying again.";

      return false;
    } finally {
      this.busy = "";
    }
  }

  get disabled() {
    return Boolean(this.busy || this.loading || this.error);
  }
}
