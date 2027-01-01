import { untrack } from "svelte";
import { ui } from "@canopy/contracts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";

export function useNewThreadSuggestion(
  workspace: () => string | undefined,
  settings: () => ui.ThreadSuggestionSettings | undefined,
  blank: () => boolean,
) {
  const overview = useOverview();

  const scope = $derived.by(() => {
    const workspaceId = workspace();
    const value = settings();

    if (!workspaceId || !value || !(value.github || (value.linearAccountId && value.linearProjectId))) return "";

    return JSON.stringify([workspaceId, value.github, value.linearAccountId, value.linearProjectId]);
  });

  let result = $state.raw<{ scope: string; value: ui.GetNewThreadSuggestionResponse }>();
  const current = $derived(blank() && result?.scope === scope ? result.value : undefined);

  $effect(() => {
    const key = scope;
    const workspaceId = untrack(workspace);
    result = undefined;

    if (!key || !workspaceId) return;
    const controller = new AbortController();
    let requested = false;

    const unsubscribe = overview.subscribe((event) => {
      if (event.change.case !== "connectorsChanged" || !requested) return;
      result = undefined;
      controller.abort();
    });

    // Wait for the first blank draft in this scope. Later edits only control visibility.
    $effect(() => {
      if (requested || !blank()) return;
      requested = true;
      const query = new URLSearchParams({ workspaceId });

      void requestJson("GET", `/api/threads/new-suggestion?${query}`, undefined, 18_000, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted && key === scope)
            result = { scope: key, value: decode(ui.GetNewThreadSuggestionResponseSchema, data) };
        })
        .catch(() => {});
    });

    return () => {
      unsubscribe();
      controller.abort();
    };
  });

  return {
    // Keep room for the issue even while it loads or typing hides it.
    get enabled() {
      return Boolean(scope);
    },
    get current() {
      return current;
    },
  };
}
