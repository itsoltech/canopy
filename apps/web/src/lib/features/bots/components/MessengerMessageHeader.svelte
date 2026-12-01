<script lang="ts">
  import type { ChatMessageView } from "@canopy/domain/bot-chat";
  import ConnectorIcon from "#lib/features/connectors/ConnectorIcon.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";

  let {
    direction,
    label,
  }: { direction: NonNullable<ChatMessageView["messengerDirection"]>; label: string | undefined } = $props();

  const sent = $derived(direction === "sent");
  const parts = $derived(label?.split(" · ") ?? []);
  const providers = ["Slack", "Telegram", "Discord"];

  const providerIndex = $derived.by(() => {
    if (sent) return providers.includes(parts[0] ?? "") ? 0 : -1;

    // Display names can contain the separator. New labels put the author ID after the name.
    const afterAuthor = parts.findIndex(
      (part, index) => providers.includes(part) && / \(-?[A-Za-z0-9]+\)$/.test(parts[index - 1] ?? ""),
    );

    return afterAuthor >= 0 ? afterAuthor : parts.findIndex((part) => providers.includes(part));
  });

  const provider = $derived(parts[providerIndex]);
  const context = $derived(parts.filter((_, index) => index !== providerIndex).join(" · "));
</script>

<div
  data-quote-skip
  class="grid min-w-0 gap-0.5 border-b border-zinc-950/10 bg-zinc-100/75 px-3 py-2 text-sm/5 wrap-anywhere sm:px-4 sm:text-xs/5 dark:border-white/10 dark:bg-zinc-800/35"
>
  <p class="flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
    {#if provider}
      <ConnectorIcon type={provider.toLowerCase()} class="text-zinc-600 dark:text-zinc-300" />
    {:else}
      <Icon name={sent ? "paper-airplane" : "arrow-down-tray"} />
    {/if}
    {sent ? `Sent to ${provider ?? "a channel"}` : `From ${provider ?? "a channel"}`}
  </p>
  {#if context}<p class="text-zinc-600 dark:text-zinc-400">{context}</p>{/if}
</div>
