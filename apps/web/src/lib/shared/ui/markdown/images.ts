import { getContext, setContext, type Component, type Snippet } from "svelte";
import type { ClassValue } from "svelte/elements";
import type { MarkdownImage } from "@canopy/domain/markdown";

export type ImageRenderer = Snippet<[MarkdownImage]>;

export type LinkIconRenderer = Component<{ href: string; class?: ClassValue }>;

interface Images {
  readonly render: ImageRenderer | undefined;
  readonly linkIcon: LinkIconRenderer | undefined;
}

const key = Symbol("markdown-images");
export const provideImages = (scope: Images) => setContext(key, scope);
export const useImages = () => getContext<Images>(key);
