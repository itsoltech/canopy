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
  import { hasPlan } from "./planning.ts";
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
  const home = $derived(!id && !page.url.searchParams.has("create") && clone === null);
  let composing = $state(untrack(() => hasPlan(api.list.key, id)));

  // Pin the first choice so a background refresh never replaces a draft or changes the open run.
  $effect(() => {
    if (!home) {
      composing = false;

      return;
    }

    if (composing || (!history.loaded && !history.error)) return;

    if (runs[0]) void goto(runHref(runs[0].id), { replaceState: true });
    else composing = true;
  });

  const read = $derived(id && isUuid(id) && !id.includes("~") ? api.detail(id) : undefined);
  const current = $derived(read?.snapshot);
  const result = $derived(current?.data);
  const run = $derived(result === "missing" || result === "deleted" ? undefined : result);
  const status = $derived(run?.status);

  function showHistory(outcome: "missing" | "deleted") {
    if (outcome === "deleted") toast("Run deleted");
    else toast("This run is no longer available. Choose another run.", { tone: "info" });
    void goto("/autoresearch?create=1", { replaceState: true });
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

{#snippet historyMenu()}
  <RunHistory {id} {api} {refresh} />
{/snippet}

<TopBar>
  <Crumb href={id ? "/autoresearch?create=1" : undefined} current>Autoresearch</Crumb>
  {#snippet actions()}
    {#if id}{#key id}{@render historyMenu()}{/key}{/if}
  {/snippet}
</TopBar>
{#if home && !composing}
  <p role="status" class="px-6 py-3 text-sm/6 text-muted">Loading recent runs…</p>
{:else}
  <div class={["mx-auto min-h-0 w-full flex-1", id ? "max-w-[100rem]" : "@container/split max-w-5xl", className]}>
    <div
      class={[
        "grid h-full min-w-0 grid-cols-1 px-3 sm:px-6",
        id
          ? "grid-rows-1"
          : "grid-rows-[auto_minmax(0,1fr)] @3xl/split:grid-cols-[15rem_minmax(0,1fr)] @3xl/split:grid-rows-1 @3xl/split:gap-6",
      ]}
    >
      {#if !id}{@render historyMenu()}{/if}
      {#key JSON.stringify([id, clone, trial, inputs])}
        <div class="min-h-0 min-w-0 scroll-stable overflow-y-auto overscroll-contain px-1 pt-3 pb-8 @3xl/split:pt-6">
          <div in:pageIn={{ from: id ? 1 : -1 }} class="grid min-w-0 grid-cols-1 gap-4">
            {#if !id}
              <NewRun {api} {clone} {trial} {inputs} onmissing={() => showHistory("missing")} />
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
