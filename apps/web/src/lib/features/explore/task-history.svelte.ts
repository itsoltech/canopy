import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { isString, listOf, parseJson } from "#lib/shared/json.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { findTask } from "./catalog.ts";

type List = "favorites" | "recent";

const recentLimit = 5;

/** Only catalog IDs belong on disk. A preview, a search and the selected project leave no history. */
export class TaskHistory {
  filter = $state("all");
  favorites = $state.raw<string[]>([]);
  recent = $state.raw<string[]>([]);
  #unsaved = new Set<List>();

  constructor(readonly scope: string) {}

  #key(list: List) {
    return `canopy:explore:v1:${this.scope}:${list}`;
  }

  #load(list: List) {
    if (!this.scope || this.#unsaved.has(list)) return;

    try {
      const stored = parseJson(localStorage.getItem(this.#key(list)) ?? "");

      const known = listOf(stored)
        .filter(isString)
        .filter((id) => findTask(id));

      const ids = [...new Set(known)];

      this[list] = list === "recent" ? ids.slice(0, recentLimit) : ids;
    } catch {
      // Storage can be disabled. Keep this tab usable.
    }
  }

  connect() {
    if (!this.scope) return;

    const sync = (event?: StorageEvent) => {
      if (!event?.key || event.key === this.#key("favorites")) this.#load("favorites");

      if (!event?.key || event.key === this.#key("recent")) this.#load("recent");
    };

    sync();
    window.addEventListener("storage", sync);

    return () => window.removeEventListener("storage", sync);
  }

  #save(list: List, ids: string[]) {
    if (!this.scope) return;
    this[list] = ids;

    try {
      if (ids.length) localStorage.setItem(this.#key(list), JSON.stringify(ids));
      else localStorage.removeItem(this.#key(list));
      this.#unsaved.delete(list);
    } catch {
      this.#unsaved.add(list);

      if (list === "favorites" || !ids.length)
        toast("This change only applies in this tab. Allow browser storage to keep it.", { tone: "error" });
    }
  }

  toggle(id: string) {
    this.#load("favorites");
    const ids = this.favorites;
    const removing = ids.includes(id);
    this.#save("favorites", removing ? ids.filter((entry) => entry !== id) : [id, ...ids]);

    if (!removing && this.filter !== "you" && !this.#unsaved.has("favorites")) toast("Saved in For you.");
  }

  tried(id: string) {
    this.#load("recent");
    this.#save("recent", [id, ...this.recent.filter((entry) => entry !== id)].slice(0, recentLimit));
  }

  clearRecent() {
    this.#save("recent", []);
  }
}

// Keep the filter and any storage-denied changes across list/detail navigation in this tab.
let current: TaskHistory | undefined;

function forScope(scope: string) {
  if (current?.scope !== scope) current = new TaskHistory(scope);

  return current;
}

export function useTaskHistory() {
  const gateway = useGatewayCapabilities();
  const history = $derived(forScope(gateway?.verified ? gateway.clientPreferencesScope : ""));
  $effect(() => history.connect());

  return () => history;
}
