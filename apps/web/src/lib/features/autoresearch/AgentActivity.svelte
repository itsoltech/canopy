<script lang="ts">
  import type { ResearchRun } from "@canopy/domain/autoresearch";
  import type { researchActivity } from "@canopy/ui/autoresearch";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import ActivityTranscript from "./ActivityTranscript.svelte";

  let {
    run,
    activity,
    class: className,
  }: { run: ResearchRun; activity: ReturnType<typeof researchActivity>; class?: ClassValue } = $props();

  const overview = useOverview();
  const ongoing = $derived(run.status === "running" || run.status === "paused");
  let open = $state(untrack(() => run.status === "running"));
  let choice = $state("follow");
  let reading = $state("");
  const role = $derived(choice === "follow" ? reading || activity.preferred : choice);
  const agent = $derived(activity.agents.find((speaker) => speaker.role === role));
  const active = $derived(activity.agents.find((speaker) => speaker.role === activity.active));
  const deleted = $derived(agent?.threadId && overview.threads.get(agent.threadId)?.deletedAt);

  const options = $derived([
    ...(ongoing ? [{ value: "follow", label: "Follow active" }] : []),
    ...activity.agents.map(({ role, label }) => ({ value: role, label })),
  ]);

  function choose(value: string) {
    choice = value;
    reading = "";
  }
</script>

{#if agent}
  <Disclosure
    bind:open
    align="center"
    grid
    class={["min-w-0 rounded-xl border border-divider bg-surface", className]}
    summaryClass="px-3 py-2.5"
    onchange={(expanded) => {
      if (!expanded) reading = "";
    }}
  >
    {#snippet summary()}
      <span class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span class="flex items-center gap-2 font-semibold"><Icon name="chat-bubble-left-right" />Agent activity</span>
        {#if active}
          <TruncatedText
            class="text-sm/5 text-muted"
            text={`${agent.role !== active.role ? "Active · " : ""}${active.label} · ${active.model || "Default model"}`}
          />
        {:else if run.status === "running"}
          <span class="text-sm/5 text-muted">Worker measurement</span>
        {/if}
      </span>
    {/snippet}

    <div class="grid min-w-0 grid-cols-1 gap-2 border-t border-divider px-3 py-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        {#if activity.agents.length > 1}
          <SegmentedChoice
            label="Agent to follow"
            {options}
            bind:value={() => (choice === "follow" && ongoing && role === activity.preferred ? "follow" : role), choose}
            class="flex-wrap @max-md:[&>button]:px-1.5"
          />
        {/if}
        {#if !active || agent.role !== active.role}
          <TruncatedText class="text-sm/5 text-muted" text={`${agent.label} · ${agent.model || "Default model"}`} />
        {/if}
        {#if agent.threadId && !deleted}
          <TextLink class="text-sm/5" href="/threads/{agent.threadId}">Open thread</TextLink>
        {/if}
      </div>
      {#if deleted}
        <p class="text-muted">This thread was deleted.</p>
      {:else if agent.threadId}
        {#key agent.threadId}
          <ActivityTranscript id={agent.threadId} onreading={(value) => (reading = value ? role : "")} />
        {/key}
      {:else}
        <p class="text-muted">
          {run.phase === "baseline" && ongoing
            ? "Agent activity starts after the baseline measurement."
            : "This agent hasn’t started a thread."}
        </p>
      {/if}
    </div>
  </Disclosure>
{/if}
