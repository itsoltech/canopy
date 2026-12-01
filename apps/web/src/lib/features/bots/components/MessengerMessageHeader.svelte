<script lang="ts">
  import type { ChatMessageView } from "@canopy/domain/bot-chat";
  import ConnectorIcon from "#lib/features/connectors/ConnectorIcon.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";

  /**
   * The toggle of a Slack, Telegram or Discord message. Folded, it is one line: the author (or where it
   * went) and the first line of the text. Open, it shows the source and the channel, thread and account.
   */
  let {
    direction,
    label,
    preview,
    controls,
    expanded = $bindable(false),
  }: {
    direction: NonNullable<ChatMessageView["messengerDirection"]>;
    label: string | undefined;
    preview: string;
    /** Id of the body this header opens. */
    controls: string;
    expanded?: boolean;
  } = $props();

  const sent = $derived(direction === "sent");
  const parts = $derived(label?.split(" · ") ?? []);
  const providers = ["Slack", "Telegram", "Discord"];
  const authorId = / \(-?[A-Za-z0-9]+\)$/;

  const providerIndex = $derived.by(() => {
    if (sent) return providers.includes(parts[0] ?? "") ? 0 : -1;

    // Display names can contain the separator. New labels put the author ID after the name.
    const afterAuthor = parts.findIndex(
      (part, index) => providers.includes(part) && authorId.test(parts[index - 1] ?? ""),
    );

    return afterAuthor >= 0 ? afterAuthor : parts.findIndex((part) => providers.includes(part));
  });

  const provider = $derived(parts[providerIndex]);
  const context = $derived(parts.filter((_, index) => index !== providerIndex).join(" · "));
  const title = $derived(sent ? `Sent to ${provider ?? "a channel"}` : `From ${provider ?? "a channel"}`);

  // Labels of received messages start with the author; the folded row names them without the ID.
  const author = $derived(
    !sent && providerIndex > 0 ? parts.slice(0, providerIndex).join(" · ").replace(authorId, "") : undefined,
  );
</script>

<div
  data-quote-skip
  class={[
    "grid min-w-0 text-sm/5 sm:text-xs/5",
    expanded && "border-b border-zinc-950/10 bg-zinc-100/75 dark:border-white/10 dark:bg-zinc-800/35",
  ]}
>
  <button
    type="button"
    class={[
      "flex min-w-0 items-center gap-2 px-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:px-4 pointer-coarse:min-h-11",
      expanded && context ? "pt-2" : "py-2",
      !expanded && "hover:bg-zinc-950/2.5 dark:hover:bg-white/2.5",
    ]}
    aria-expanded={expanded}
    aria-controls={controls}
    onclick={() => (expanded = !expanded)}
  >
    {#if provider}
      <ConnectorIcon type={provider.toLowerCase()} class="shrink-0 text-zinc-600 dark:text-zinc-300" />
    {:else}
      <Icon name={sent ? "paper-airplane" : "arrow-down-tray"} class="shrink-0" />
    {/if}
    {#if expanded}
      <span class="min-w-0 flex-1 font-semibold wrap-anywhere text-zinc-900 dark:text-zinc-100">{title}</span>
    {:else}
      <span class="max-w-1/2 shrink-0 truncate font-semibold text-zinc-900 dark:text-zinc-100">
        {#if author}<span class="sr-only">{title}:</span> {author}{:else}{title}{/if}
      </span>
      <span class="min-w-0 flex-1 truncate text-zinc-600 dark:text-zinc-400">{preview}</span>
    {/if}
    <Icon
      name="chevron-down"
      class={["t-acc-chevron size-3.5 shrink-0 fill-zinc-500 dark:fill-zinc-400", expanded && "rotate-180"]}
    />
  </button>
  {#if expanded && context}<p class="px-3 pb-2 wrap-anywhere text-zinc-600 sm:px-4 dark:text-zinc-400">
      {context}
    </p>{/if}
</div>
