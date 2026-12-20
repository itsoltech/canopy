<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import { fullDateLabel, privateQuestionReply } from "../chat-timeline.ts";
  import type { ChatEventView } from "@canopy/domain/bot-chat";
  import { decodeThemeBuilderPatch } from "@canopy/ui/theme-builder";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import BotSettingChangesDialog from "../settings/BotSettingChangesDialog.svelte";
  import PluginProposalCard from "#lib/features/plugins/proposals/PluginProposalCard.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import ThreadEventLink from "./ThreadEventLink.svelte";
  import QuestionAnswer from "./QuestionAnswer.svelte";

  /** Something that happened rather than something said, centered: "Deleted routine · Canopy: scalenie PR #443 po CI". */
  let { event, class: className }: { event: ChatEventView; class?: ClassValue } = $props();
  let viewing = $state(false);
  const settings = useSettings();

  const reply = $derived(privateQuestionReply(event));

  const themeHref = $derived(
    event.themeBuilderPatch && decodeThemeBuilderPatch(event.themeBuilderPatch)
      ? `/settings/appearance?${new URLSearchParams({ theme: event.themeBuilderPatch })}#topic-themes`
      : undefined,
  );

  const icons: Record<ChatEventView["kind"], IconName> = {
    routine_created: "arrow-path-rounded-square",
    routine_deleted: "trash",
    routines_disabled: "no-symbol",
    relayed_message: "chat-bubble-left",
    joined: "user-group",
    info: "information-circle",
  };
</script>

<div
  class={[
    "flex flex-wrap items-center gap-1.5 text-sm/5 text-zinc-500 dark:text-zinc-400",
    event.threadId ? "@container justify-start" : "justify-center px-3 text-center",
    className,
  ]}
  title={fullDateLabel(event.at)}
>
  {#if event.pluginProposal?.attachment}
    <PluginProposalCard attachment={event.pluginProposal.attachment} />
  {:else if themeHref}
    <ButtonLink href={themeHref} size="sm">Review theme</ButtonLink>
  {:else if event.threadId && event.text.trim() && settings.moduleEnabled("threads")}
    <ThreadEventLink threadId={event.threadId} notice={event.text} reply={event.threadReplyExcerpt} />
  {:else if reply}
    <Disclosure
      remember="answer-details"
      class="w-full max-w-(--chat-prose-width)"
      summaryClass="mx-auto w-fit px-2 py-1 text-muted hover:bg-zinc-950/5 hover:text-ink sm:text-xs/5 dark:hover:bg-white/5 pointer-coarse:min-h-11"
      align="center"
    >
      {#snippet summary()}Question answered{/snippet}
      <div class="grid gap-2 px-2 pt-2 text-start">
        <p
          class="text-base/6 wrap-anywhere whitespace-pre-wrap text-zinc-700 select-text sm:text-sm/6 dark:text-zinc-300"
        >
          {reply.prompt}
        </p>
        <QuestionAnswer text={reply.answer} />
      </div>
    </Disclosure>
  {:else}
    <span class="min-w-0 text-pretty wrap-anywhere">
      <Icon name={icons[event.kind]} class="inline-block fill-zinc-400 align-text-bottom dark:fill-zinc-500" />
      {event.text}{#if event.detail}<span class="text-zinc-400 dark:text-zinc-600">{" · "}</span><span
          class="text-zinc-700 dark:text-zinc-300">{event.detail}</span
        >{/if}
    </span>
  {/if}
  {#if event.changes?.length}<Button size="sm" variant="ghost" onclick={() => (viewing = true)}>View</Button>{/if}
</div>
{#if event.changes?.length}
  <BotSettingChangesDialog bind:open={viewing} {event} />
{/if}
