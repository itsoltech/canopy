<script lang="ts">
  import { needsYou } from "@canopy/domain/thread-activity";
  import { researchLines } from "@canopy/ui/autoresearch";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ThreadWatchNotice from "#lib/features/threads/components/ThreadWatchNotice.svelte";
  import { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";

  let {
    id,
    onreading,
    class: className,
  }: {
    id: string;
    onreading: (reading: boolean) => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const view = new ThreadState();
  const lines = $derived(researchLines(view.ownTurns, view.ownEntries));
  const live = $derived(view.connection === "live");
  const waiting = $derived(!!view.thread && needsYou(view.thread));

  const status = $derived(
    live
      ? waiting
        ? "Waiting for input"
        : view.running
          ? "Live"
          : view.thread?.status === "archived"
            ? "Archived"
            : "Recent activity"
      : {
          connecting: "Connecting…",
          syncing: "Syncing…",
          reconnecting: "Reconnecting…",
          error: "Disconnected",
          live: "",
        }[view.connection],
  );

  let viewport: HTMLDivElement;
  let content: HTMLOListElement;
  let following = $state(true);

  function follow(value: boolean) {
    if (value === following) return;
    following = value;
    onreading(!value);
  }

  function trackPosition(element: HTMLDivElement) {
    // Switching speakers can detach this element before its last scroll event arrives.
    if (element === viewport && element.isConnected)
      follow(element.scrollHeight - element.scrollTop - element.clientHeight < 16);
  }

  function jump() {
    viewport.scrollTop = viewport.scrollHeight;
    follow(true);
  }

  onMount(() => {
    const stop = view.history.connect(id, () => overview.threads.get(id)?.status);

    const element = viewport;

    const observer = new ResizeObserver(() => {
      if (following) element.scrollTop = element.scrollHeight;
    });

    observer.observe(content);
    observer.observe(element);

    return () => {
      observer.disconnect();
      stop();
    };
  });
</script>

<div class={["grid min-w-0 grid-cols-1 gap-1", className]}>
  <div class="flex min-h-8 flex-wrap items-center justify-between gap-2 text-sm/5 text-muted">
    <span role="status" class="inline-flex items-center gap-2">
      <StatusDot
        active={live && view.running && !waiting}
        tone={waiting ? "amber" : live && view.running ? "emerald" : "neutral"}
      />
      {status}
    </span>
    {#if waiting}
      <TextLink href="/threads/{id}">Respond in thread</TextLink>
    {/if}
    {#if !following}
      <Button size="sm" icon="arrow-down" onclick={jump}>Jump to latest</Button>
    {/if}
  </div>
  <ThreadWatchNotice {view} />
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard scrolling belongs to this labelled transcript.) -->
  <div
    bind:this={viewport}
    class="max-h-[min(48dvh,26rem)] min-w-0 overflow-y-auto rounded-md focus-ring"
    role="region"
    aria-label="Recent agent activity"
    tabindex="0"
    onscroll={(event) => trackPosition(event.currentTarget)}
  >
    <ol bind:this={content} class="grid min-w-0 grid-cols-1 pr-2 select-text">
      {#each lines as line (line.key)}
        {@const failed = line.state === "failed"}
        {@const working = line.state === "working" && live && !waiting && view.running}
        {#if line.kind === "turn"}
          <li class="sticky top-0 z-10 flex items-center gap-2 bg-surface py-1 text-sm/5 font-medium text-muted">
            {line.title}
            {#if failed}<span class="text-rose-700 dark:text-rose-300">Unfinished</span>{/if}
            <span class="h-px flex-1 bg-divider"></span>
          </li>
        {:else}
          <li
            class={[
              "grid min-w-0 grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 rounded-md px-2 py-1.5",
              working && "bg-sky-500/5 dark:bg-sky-400/10",
            ]}
          >
            <span class="flex h-5 items-center justify-center">
              {#if failed}
                <Icon name="exclamation-circle" tone="inherit" class="text-rose-700 dark:text-rose-300" />
              {:else if working}
                <StatusDot tone="sky" active />
              {:else}
                <Icon name={line.kind === "message" ? "chat-bubble-left" : "check-circle"} size="sm" />
              {/if}
            </span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-baseline gap-x-2 text-sm/5">
                <span class="font-medium">{line.title}</span>
                {#if failed}<span class="text-rose-700 dark:text-rose-300">Unsuccessful</span>
                {:else if working}<span class="text-sky-700 dark:text-sky-300"
                    >{line.kind === "message" ? "Writing…" : "In progress"}</span
                  >{/if}
                {#if line.kind === "action" && line.text}<span class="text-muted">{line.text}</span>{/if}
              </div>
              {#if line.kind === "message" && line.text}
                <!-- Show a partial last line immediately, even when the update has no newline. -->
                <Markdown text={line.text} class="mt-1" />
              {/if}
              {#if line.truncated}
                <TextLink class="text-sm/5" href="/threads/{id}">Read more in thread</TextLink>
              {/if}
            </div>
          </li>
        {/if}
      {/each}
    </ol>
    {#if view.loaded && (!lines.length || lines.at(-1)?.kind === "turn")}
      <p class="py-2 text-muted">{view.running ? "Waiting for the first update…" : "No updates yet."}</p>
    {/if}
  </div>
</div>
