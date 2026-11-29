<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { TransitionConfig } from "svelte/transition";
  import type { ui } from "@canopy/contracts";
  import { issueTrackerName } from "@canopy/domain/mentions";
  import Button from "#lib/shared/ui/Button.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { duration, inOut, rise, smoothOut } from "#lib/shared/ui/motion.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";

  let {
    hasProject,
    suggestion,
    onuse,
    class: className,
  }: {
    hasProject: boolean;
    suggestion?: ui.GetNewThreadSuggestionResponse | undefined;
    onuse: (issue: ui.IssueSearchMatch) => void;
    class?: ClassValue;
  } = $props();

  const issue = $derived(suggestion?.issue);
  const fallback = $derived(hasProject ? "What should we work on?" : "Create a project first");
  const title = $derived(issue?.title ?? fallback);

  /** Transitions Pro smoky dissolve, scaled to type: the blur builds before the old text fades out. */
  function dissolveTitle(
    _node: HTMLElement,
    _params: undefined,
    { direction }: { direction: "in" | "out" | "both" },
  ): TransitionConfig {
    if (motionPreferences.reduced) return { duration: 0 };
    const leaving = direction === "out";

    return {
      delay: leaving ? 0 : duration("micro"),
      duration: duration(leaving ? "quick" : "fast"),
      easing: leaving ? inOut : smoothOut,
      css: (t, u) =>
        `opacity: ${leaving ? 1 - u ** 1.6 : t}; filter: blur(calc(var(--blur-medium) * ${u})); ` +
        `scale: ${leaving ? 1 + 0.02 * u : 1 - 0.04 * u}; ` +
        `translate: 0 calc(var(--distance-micro) * ${leaving ? u : -u});`,
    };
  }
</script>

<div class={["relative min-w-0 text-center", className]}>
  <h1
    aria-label={title}
    class="relative text-3xl font-medium tracking-tight text-balance text-zinc-950 dark:text-white"
  >
    <span class="invisible block" aria-hidden="true">{fallback}</span>
    {#key title}
      <span class="absolute inset-0 grid content-center" aria-hidden="true" in:dissolveTitle out:dissolveTitle>
        {#if issue}<TruncatedText text={title} />{:else}{title}{/if}
      </span>
    {/key}
  </h1>
  {#if issue}
    {@const match = issue}
    {#key match.url}
      <div
        class="absolute inset-x-0 top-full mt-1 flex items-center justify-center gap-2"
        in:rise={{ delay: duration("quick"), instant: motionPreferences.reduced }}
        out:rise={{ instant: motionPreferences.reduced }}
      >
        <div
          class="grid min-w-0 justify-items-end text-xs text-zinc-600 sm:flex sm:items-center sm:gap-1.5 dark:text-zinc-400"
        >
          <TruncatedText text={`${issueTrackerName(match.provider)} · ${match.key}`} />
          <span class="hidden sm:inline" aria-hidden="true">·</span>
          <span class="shrink-0 whitespace-nowrap"
            >{suggestion?.highPriority ? "High priority" : "Assigned to you"}</span
          >
        </div>
        <Button size="sm" class="shrink-0" onclick={() => onuse(match)}>Use suggestion</Button>
      </div>
    {/key}
  {/if}
</div>
