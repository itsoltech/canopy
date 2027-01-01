<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import InlineLink from "../InlineLink.svelte";
  import { useImages } from "./images.ts";

  let {
    href,
    title,
    children,
    class: className,
  }: {
    href: string;
    title?: string | undefined;
    children: Snippet;
    class?: ClassValue;
  } = $props();

  const images = useImages();
</script>

<InlineLink
  {href}
  {title}
  target={href.startsWith("#") ? undefined : "_blank"}
  rel="noopener noreferrer nofollow"
  class={[
    "font-medium text-sky-700 underline decoration-sky-700/30 underline-offset-2 focus-ring hover:decoration-sky-700 dark:text-sky-400 dark:decoration-sky-400/30 dark:hover:decoration-sky-400",
    className,
  ]}
  >{#if images?.linkIcon}<images.linkIcon {href} class="me-1" />{/if}{@render children()}</InlineLink
>
