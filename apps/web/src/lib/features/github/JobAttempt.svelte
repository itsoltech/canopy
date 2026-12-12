<script lang="ts">
  import type { github } from "@canopy/contracts";
  import { attemptInfo, type Evidence } from "@canopy/client-state/job-attempts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import { swap, expand } from "#lib/shared/ui/motion.ts";
  import CheckStateIcon from "./CheckStateIcon.svelte";

  let {
    job,
    ambiguous,
    evidence,
    showError,
    class: className,
  }: {
    job: github.PullRequestJob;
    ambiguous: boolean;
    evidence: Evidence | undefined;
    showError: () => void;
    class?: ClassValue;
  } = $props();

  const info = $derived(attemptInfo(job));
</script>

{#key job.id}
  <section class={["grid min-w-0 gap-2", className]} aria-label={`Attempt ${job.attempt}`} in:swap>
    <div class="flex flex-wrap items-center justify-between gap-2 font-medium">
      <p class="flex items-center gap-2">
        <span aria-hidden="true"><CheckStateIcon look={info.look} /></span>{info.look.label}
      </p>
      {#if info.duration}<p class="tabular-nums">{info.duration}</p>{/if}
    </div>
    {#if info.started}<p class="text-sm/5 text-zinc-500 tabular-nums dark:text-zinc-400">{info.started}</p>{/if}
    <div class="flex flex-wrap items-center gap-x-4 text-sm/5">
      {#if ambiguous && info.jobUrl}<a
          href={info.jobUrl}
          target="_blank"
          rel="noreferrer"
          class="flex min-h-9 items-center underline underline-offset-2 focus-ring">Open job {job.id}</a
        >{/if}
      {#if info.url}<a
          href={info.url}
          target="_blank"
          rel="noreferrer"
          class="flex min-h-9 items-center underline underline-offset-2 focus-ring"
          aria-label={`Open run for attempt ${job.attempt} on GitHub`}>Open run on GitHub</a
        >{/if}
    </div>
    {#if evidence}
      <div role="status" in:expand={{ instantReduced: true }} class="grid min-w-0 gap-1">
        <p class="text-sm/5 text-pretty text-zinc-600 dark:text-zinc-400">{evidence.label}</p>
        {#if evidence.text}<pre
            class="rounded-md bg-zinc-950/4 p-3 font-mono text-sm/5 wrap-anywhere whitespace-pre-wrap select-text dark:bg-white/5">{evidence.text}</pre>{/if}
      </div>
    {/if}
    {#if info.failed && (!evidence || evidence.retry)}
      <Button size="sm" class="justify-self-start" onclick={showError}
        >{evidence?.retry ? "Retry" : "Show first error"}</Button
      >
    {/if}
  </section>
{/key}
