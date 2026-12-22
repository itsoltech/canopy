<script lang="ts">
  import type { ComponentProps } from "svelte";
  import LinkIcon from "#lib/features/messages/LinkIcon.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import WideMessagePreview from "./WideMessagePreview.svelte";

  // Incoming messages can be inside a clipping fold. Anchor the button to the enclosing bubble there.
  let {
    pending = false,
    inBubble = false,
    ...markdown
  }: ComponentProps<typeof Markdown> & { pending?: boolean; inBubble?: boolean } = $props();

  let source = $state<HTMLDivElement>();
</script>

<div class={["min-w-0", !inBubble && "relative"]} bind:this={source}>
  <Markdown {...markdown} linkIcon={LinkIcon} />
  {#if !pending && !markdown.streaming}
    <WideMessagePreview {source} text={markdown.text}>
      <Markdown
        {...markdown}
        linkIcon={LinkIcon}
        class={[
          "[&_blockquote]:max-w-(--chat-prose-width) [&_ol]:max-w-(--chat-prose-width) [&_p]:max-w-(--chat-prose-width) [&_ul]:max-w-(--chat-prose-width)",
          markdown.class,
        ]}
      />
    </WideMessagePreview>
  {/if}
</div>
