<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import NoticeAction from "./NoticeAction.svelte";
  import RetryCountdown from "./RetryCountdown.svelte";
  import type { NoticeGroup, NoticeHandlers, NoticeSeverity } from "./source-groups.ts";

  /**
   * One notice group: an icon for who acts next, a counted title, one sentence, and at most one action at the
   * trailing edge. A group of several members lists them behind `Show repositories`, in a box that scrolls on its
   * own; a group of one names it in the title. A rate-limited group counts down to its next read.
   */
  let {
    group,
    handlers,
    retrying = false,
    ondone,
    class: className,
  }: {
    group: NoticeGroup;
    handlers: NoticeHandlers;
    retrying?: boolean;
    ondone?: (() => void) | undefined;
    class?: ClassValue;
  } = $props();

  const looks: Record<NoticeSeverity, { icon: IconName; tone: string }> = {
    action: { icon: "exclamation-triangle", tone: "text-amber-600 dark:text-amber-400" },
    waiting: { icon: "clock", tone: "text-zinc-500 dark:text-zinc-400" },
    info: { icon: "information-circle", tone: "text-sky-600 dark:text-sky-400" },
  };

  const look = $derived(looks[group.severity]);

  const shown = $derived(
    (group.action?.kind !== "filter" || handlers.onfilter) && (group.action?.kind !== "clear" || handlers.onclear),
  );
</script>

<div class={["flex min-w-0 gap-2", className]}>
  <span class={["flex h-5 shrink-0 items-center", look.tone]}><Icon name={look.icon} size="sm" tone="inherit" /></span>
  <div class="grid min-w-0 flex-1 grid-cols-1 gap-0.5 text-sm/5 sm:text-xs/5">
    <div class="flex min-w-0 items-start gap-2">
      <p class="min-w-0 flex-1 font-medium text-pretty wrap-anywhere text-zinc-800 dark:text-zinc-200">
        {group.title}
      </p>
      {#if group.action && shown}
        <div class="flex shrink-0"><NoticeAction action={group.action} {handlers} {retrying} {ondone} /></div>
      {/if}
    </div>
    {#if group.body || (group.retryAt && group.kind === "rate_limit")}
      <p class="flex min-w-0 flex-wrap justify-between gap-x-3 text-zinc-500 dark:text-zinc-400">
        {#if group.body}<span class="min-w-0 text-pretty wrap-anywhere">{group.body}</span>{/if}
        {#if group.retryAt && group.kind === "rate_limit"}<RetryCountdown retryAt={group.retryAt} />{/if}
      </p>
    {/if}
    {#if group.members.length > 1}
      <Disclosure summaryClass="py-0.5 text-zinc-600 dark:text-zinc-300">
        {#snippet summary()}Show {group.noun.many}{/snippet}
        <ul role="list" class="max-h-40 scroll-stable overflow-y-auto py-0.5 pl-6">
          {#each group.members as member (member.key)}
            <li class="flex min-w-0 items-baseline gap-2">
              <TruncatedText text={member.label} class="text-zinc-700 dark:text-zinc-300" />
              {#if member.detail}
                <TruncatedText text={member.detail} class="flex-1 text-zinc-500 dark:text-zinc-400" />
              {/if}
            </li>
          {/each}
        </ul>
      </Disclosure>
    {/if}
  </div>
</div>
