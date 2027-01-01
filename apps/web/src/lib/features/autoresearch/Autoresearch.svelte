<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { isUuid } from "@canopy/domain/humanize";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { queries, revalidateEvery } from "#lib/shared/queries.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import { pageIn } from "#lib/shared/ui/motion.ts";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { researchApi, runHref } from "./api.ts";
  import NewRun from "./NewRun.svelte";
  import { draftHref, researchDrafts } from "./drafts.svelte.ts";
  import RunDetail from "./RunDetail.svelte";
  import RunHistory from "./RunHistory.svelte";

  let { scope, class: className }: { scope: string; class?: ClassValue } = $props();

  const overview = useOverview();
  const api = $derived(researchApi(scope));
  const history = $derived(api.list.snapshot);
  const runs = $derived(history.data?.runs ?? []);
  const id = $derived(page.url.searchParams.get("run") || "");
  const clone = $derived(page.url.searchParams.get("clone"));
  const trial = $derived(page.url.searchParams.get("trial"));
  const inputs = $derived(page.url.searchParams.get("inputs"));
  const book = untrack(() => researchDrafts(scope));
  const draftId = $derived(page.url.searchParams.get("draft") ?? "");
  const composing = $derived(!id && isUuid(draftId) && !draftId.includes("~"));
  const drafts = $derived([...book.entries.values()]);
  let visible = $state(!document.hidden);

  const active = $derived.by(() => {
    const key = draftId;

    return untrack(() => book.open(key));
  });

  // Give even a new form its own history entry before the first keystroke. Back,
  // reload and a direct trip to the planning thread all return to the same draft.
  $effect(() => {
    if (id || composing) return;

    if (!page.url.searchParams.has("create") && clone === null) {
      const latest = drafts.toSorted((a, b) => b.updated - a.updated)[0];

      if (latest) {
        void goto(draftHref(latest.id), { replace: true });

        return;
      }

      if (!history.loaded && !history.error) return;

      if (runs[0]) {
        void goto(runHref(runs[0].id), { replace: true });

        return;
      }
    }

    const url = new URL(page.url.href);
    url.searchParams.set("draft", crypto.randomUUID());
    void goto(url, { replace: true });
  });

  $effect(() => {
    if (visible) for (const draft of drafts) draft.follow(api, draft.id === draftId);
  });

  const read = $derived(id && isUuid(id) && !id.includes("~") ? api.detail(id) : undefined);
  const current = $derived(read?.snapshot);
  const result = $derived(current?.data);
  const run = $derived(result === "missing" || result === "deleted" ? undefined : result);
  const status = $derived(run?.status);

  function showHistory(outcome: "missing" | "deleted") {
    if (outcome === "deleted") toast("Run deleted");
    else toast("This run is no longer available. Choose another run.", { tone: "info" });
    void goto("/autoresearch?create=1", { replace: true });
  }

  // Only the open run can navigate. A late reply for another run only updates its cache.
  $effect(() => {
    const outcome = result;

    if (outcome === "missing" || outcome === "deleted") untrack(() => showHistory(outcome));
  });

  $effect(() =>
    overview.subscribe(({ change }) => {
      if (change.case === "autoresearchDeleted") api.deleted(change.value, id);
    }),
  );

  $effect(() => revalidateEvery(api.list.key, 10000));

  // Retain a large index while inspecting the run, release it on navigation.
  $effect(() => {
    const key = read?.key;

    if (key) return () => queries.forget(key, false);
  });

  $effect(() => {
    // Finished runs can still release workers or disappear on another device.
    if (read && status) return revalidateEvery(read.key, status === "running" ? 3000 : 10000);
  });

  function refresh() {
    queries.invalidate(api.list.key);

    if (!read) return;

    if (current?.error) queries.forget(read.key);
    else queries.invalidate(read.key);
  }
</script>

<svelte:document onvisibilitychange={() => (visible = !document.hidden)} />

<TopBar>
  <Crumb current>Autoresearch</Crumb>
</TopBar>
{#if !id && !composing}
  <p role="status" class="px-6 py-3 text-sm/6 text-muted">Loading recent runs…</p>
{:else}
  <div class={["@container/split min-h-0 min-w-0 flex-1", className]}>
    <div
      class="grid h-full min-w-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] @4xl/split:grid-cols-[17rem_minmax(0,1fr)] @4xl/split:grid-rows-1"
    >
      <RunHistory {id} {api} {refresh} {draftId} {drafts} />
      {#key JSON.stringify([id, draftId])}
        <div class="min-h-0 min-w-0 scroll-stable overflow-y-auto overscroll-contain px-3 pb-6 sm:px-6 @5xl/split:px-8">
          <div
            in:pageIn={{ from: id ? 1 : -1 }}
            class={["mx-auto grid min-w-0 grid-cols-1 gap-4 pt-3 @5xl/split:pt-5", id ? "max-w-[92rem]" : "max-w-4xl"]}
          >
            {#if !id}
              <NewRun {api} draft={active} {clone} {trial} {inputs} onmissing={() => showHistory("missing")} />
            {:else if !read}
              <Alert tone="error">This link doesn’t identify a run. Choose a recent run.</Alert>
            {:else}
              {#if current?.error}
                <Alert tone="error">
                  Could not refresh this run. Check the connection and try again.
                  <Button size="sm" onclick={refresh}>Retry</Button>
                </Alert>
              {/if}
              {#if run}
                <RunDetail {api} {run} />
              {:else if !current?.error && !result}
                <p role="status" class="text-base/6 text-muted sm:text-sm/6">Loading run…</p>
              {/if}
            {/if}
          </div>
        </div>
      {/key}
    </div>
  </div>
{/if}
