<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    messengerHeader,
    publicationDateLabel,
    publicationVersion,
    type ChatPublication,
  } from "@canopy/domain/bot-chat";
  import ConnectorIcon from "#lib/features/connectors/ConnectorIcon.svelte";
  import FindableMessagePanel from "#lib/features/threads/components/items/FindableMessagePanel.svelte";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { useRemembered } from "#lib/shared/ui/memory.ts";
  import { fullDateLabel, timeLabel } from "../chat-timeline.ts";

  let {
    publication,
    at,
    label,
    senderId,
    id,
    expanded = $bindable(false),
    children,
  }: {
    publication: ChatPublication;
    at: Date;
    label: string | undefined;
    senderId: string;
    id: string;
    expanded?: boolean;
    children: Snippet;
  } = $props();

  const { first, last, provider, preview, accountName, rule } = $derived(publication);
  const { context } = $derived(messengerHeader("sent", label));
  const title = $derived(`Sent to ${provider}${accountName ? " as " + accountName : ""}`);
  const timestamp = $derived(fullDateLabel(at));
  const version = $derived(publicationVersion(preview));
  const ruleMemory = useRemembered<boolean>("publication-rule");
  let ruleOpen = $state(ruleMemory?.get() ?? false);

  $effect(() => ruleMemory?.set(ruleOpen));
</script>

{#if first}
  <div data-quote-skip class="mx-1 mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm/5 sm:mx-3">
    <div class="flex min-w-0 items-center gap-2">
      <ConnectorIcon type={provider.toLowerCase()} class="text-zinc-600 dark:text-zinc-300" />
      <span class="min-w-0 wrap-anywhere"
        ><span class="font-semibold">Sent to {provider}</span>{#if accountName}
          <span class="text-muted">{" "}as {accountName}</span>{/if}</span
      >
    </div>
    <time class="ms-auto text-xs/5 whitespace-nowrap text-muted" datetime={at.toISOString()} title={timestamp}
      >{publicationDateLabel(at, clock.now)}</time
    >
  </div>
{/if}
<div
  class={[
    "@container/post overflow-clip border-x border-t border-zinc-950/15 dark:border-white/15",
    first && "rounded-t-xl",
    last && "rounded-b-xl border-b",
    expanded ? "bg-zinc-100 dark:bg-white/5" : "bg-zinc-50 dark:bg-white/2.5",
  ]}
>
  <button
    data-quote-skip
    type="button"
    class="flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-left text-sm/5 transition-colors duration-(--duration-quick) select-none hover:bg-zinc-950/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-zinc-950/10 sm:gap-x-3 sm:px-4 dark:hover:bg-white/5 dark:active:bg-white/10"
    aria-expanded={expanded}
    aria-controls={id}
    onclick={() => (expanded = !expanded)}
  >
    <span class="sr-only">{title}</span>
    <span
      class={[
        "min-w-0 flex-1 wrap-anywhere @max-[16rem]/post:flex-none @max-[16rem]/post:basis-full",
        version ? "flex flex-wrap gap-x-1" : "line-clamp-2",
      ]}
    >
      {#if version}
        {#if version !== preview}<span class="truncate">{preview.slice(0, -version.length).trimEnd()}</span>{/if}
        <span class="max-w-full font-medium">{version}</span>
      {:else}{preview}{/if}
    </span>
    <time
      class="ms-auto shrink-0 text-xs/5 whitespace-nowrap text-muted tabular-nums"
      datetime={at.toISOString()}
      title={timestamp}
      aria-label={timestamp}>{timeLabel(at)}</time
    >
    <Icon name="chevron-down" size="sm" class={["t-acc-chevron", expanded && "rotate-180"]} />
  </button>
  <FindableMessagePanel {id} bind:expanded>
    <div class="grid min-w-0 grid-cols-1 gap-2 px-3 pb-3 sm:px-4">
      {#if context}<p class="text-xs/5 wrap-anywhere text-muted" data-quote-skip>{context}</p>{/if}
      {@render children()}
      {#if rule}
        <div class="border-t border-divider pt-2 text-sm/5 sm:text-xs/5" data-quote-skip>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded text-muted focus-ring hover:text-zinc-900 dark:hover:text-zinc-100 pointer-coarse:min-h-11"
            aria-expanded={ruleOpen}
            aria-controls="{id}-rule"
            onclick={() => (ruleOpen = !ruleOpen)}
          >
            <Icon name="shield-check" tone="inherit" size="sm" />
            Allowed by rule
            <Icon name="chevron-down" size="xs" class={["t-acc-chevron", ruleOpen && "rotate-180"]} />
          </button>
          <FindableMessagePanel id="{id}-rule" bind:expanded={ruleOpen}>
            <a
              class="mt-1 inline-block max-w-full wrap-anywhere underline underline-offset-2 focus-ring pointer-coarse:min-h-11 pointer-coarse:py-2"
              href="/bots/{senderId}?rule={encodeURIComponent(rule.id)}">{rule.label}</a
            >
          </FindableMessagePanel>
        </div>
      {/if}
    </div>
  </FindableMessagePanel>
</div>
