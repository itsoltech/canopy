<script lang="ts">
  import type { Token, Tokens } from "marked";
  import Math from "./Math.svelte";
  import { isMathToken, safeHref, normalizeHtmlTokens, isHtmlToken } from "@canopy/domain/markdown";
  import MarkdownInline from "./MarkdownInline.svelte";
  import MarkdownText from "./MarkdownText.svelte";
  import { splitSentinels, useInlineElements } from "./inline-elements.ts";
  import { useFileLinks } from "./file-links.ts";
  import { fileLinkHrefOf, filePathOf } from "./file-paths.ts";
  import InlineLink from "../InlineLink.svelte";
  import MarkdownHtml from "./MarkdownHtml.svelte";
  import MarkdownImage from "./MarkdownImage.svelte";
  import { imageFilePathOf } from "@canopy/domain/file-references";
  import MarkdownFileLink from "./MarkdownFileLink.svelte";

  let { tokens, revealProse = false }: { tokens: Token[]; revealProse?: boolean } = $props();
  const elements = useInlineElements();
  const files = useFileLinks();
  const normalized = $derived(normalizeHtmlTokens(tokens));
</script>

{#each normalized as token, index (index)}
  {#if isHtmlToken(token)}
    <MarkdownHtml nodes={token.nodes} inline />
  {:else if isMathToken(token)}
    <Math text={token.text} raw={token.raw} display={token.display} />
  {:else if token.type === "strong"}
    <strong class="font-semibold text-zinc-950 dark:text-white"
      ><MarkdownInline tokens={(token as Tokens.Strong).tokens} {revealProse} /></strong
    >
  {:else if token.type === "em"}
    <em><MarkdownInline tokens={(token as Tokens.Em).tokens} {revealProse} /></em>
  {:else if token.type === "del"}
    <del><MarkdownInline tokens={(token as Tokens.Del).tokens} {revealProse} /></del>
  {:else if token.type === "codespan"}
    {@const text = elements ? elements.restore((token as Tokens.Codespan).text) : (token as Tokens.Codespan).text}
    {@const path = files ? filePathOf(text) : undefined}
    {#if files && path}
      <!-- A file the agent named: opens in the viewer or the default app (docs/ui-api.md, "Pliki wątku"). -->
      <MarkdownFileLink
        path={text}
        class={[
          "cursor-pointer rounded-sm bg-zinc-950/5 box-decoration-clone px-1 py-px text-left font-mono text-[0.875em] text-sky-700 underline decoration-sky-700/30 decoration-dotted underline-offset-2 focus-ring hover:decoration-sky-700 dark:bg-white/10 dark:text-sky-400 dark:decoration-sky-400/30 dark:hover:decoration-sky-400",
          revealProse && "t-stream-prose-line",
        ]}>{text}</MarkdownFileLink
      >
    {:else}
      <code
        class="rounded-sm bg-zinc-950/5 box-decoration-clone px-1 py-px font-mono text-[0.875em] text-zinc-950 dark:bg-white/10 dark:text-white"
        class:t-stream-prose-line={revealProse}>{text}</code
      >
    {/if}
  {:else if token.type === "link"}
    {@const link = token as Tokens.Link}
    {@const href = safeHref(link.href)}
    {@const path = files ? fileLinkHrefOf(link.href) : undefined}
    {#if files && path}
      <MarkdownFileLink
        {path}
        class="cursor-pointer text-left font-medium text-sky-700 underline decoration-sky-700/30 underline-offset-2 focus-ring hover:decoration-sky-700 dark:text-sky-400 dark:decoration-sky-400/30 dark:hover:decoration-sky-400"
        ><MarkdownInline tokens={link.tokens} {revealProse} /></MarkdownFileLink
      >
    {:else if href}
      <InlineLink
        {href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        class="font-medium text-sky-700 underline decoration-sky-700/30 underline-offset-2 hover:decoration-sky-700 dark:text-sky-400 dark:decoration-sky-400/30 dark:hover:decoration-sky-400"
        ><MarkdownInline tokens={link.tokens} {revealProse} /></InlineLink
      >
    {:else}
      <MarkdownInline tokens={link.tokens} {revealProse} />
    {/if}
  {:else if token.type === "image"}
    {@const image = token as Tokens.Image}
    <MarkdownImage value={{ src: image.href, alt: image.text }} />
  {:else if token.type === "br"}
    <br />
  {:else if token.type === "text" && "tokens" in token && token.tokens}
    <MarkdownInline tokens={token.tokens} {revealProse} />
  {:else if token.type === "escape" || token.type === "text"}
    {@const imagePath = files && token.type === "text" ? imageFilePathOf((token as Tokens.Text).text) : undefined}
    {#if elements && (token as Tokens.Text).text.includes("\uE000")}
      {#each splitSentinels((token as Tokens.Text).text) as part, p (p)}{#if typeof part === "number"}{@render elements.render(
            part,
          )}{:else}{part}{/if}{/each}
    {:else if imagePath && files}
      <MarkdownFileLink
        path={imagePath}
        class="rounded-sm bg-zinc-950/5 px-1 font-mono text-[0.875em] text-sky-700 underline focus-ring dark:bg-white/10 dark:text-sky-400"
        >{(token as Tokens.Text).text}</MarkdownFileLink
      >
    {:else if revealProse}
      <MarkdownText text={(token as Tokens.Text).text} />
    {:else}
      {(token as Tokens.Text).text}
    {/if}
  {:else}
    {token.raw}
  {/if}
{/each}
