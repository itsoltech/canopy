import { memo, useMemo, type ReactNode } from "react";
import type { GitHubImage } from "@canopy/domain/github-images";
import type { Token } from "marked";
import { View } from "react-native";
import { lexMarkdown, withSentinels } from "@canopy/domain/markdown";
import { useMotion } from "../motion";
import { useColors } from "../theme";
import { Blocks } from "./Blocks";
import { FencedText } from "./FencedText";
import { MarkdownScopeProvider, useMarkdownScope, type InlineElements } from "./scope";

const identityRestore = (code: string) => code;

function StreamingBlocks({ tokens }: { tokens: Token[] }) {
  const scope = useMarkdownScope();
  const { stream } = useMotion();
  const streamingScope = useMemo(() => ({ ...scope, stream: { entering: stream } }), [scope, stream]);

  return (
    <MarkdownScopeProvider value={streamingScope}>
      <Blocks tokens={tokens} />
    </MarkdownScopeProvider>
  );
}

/**
 * Markdown from agents, bots and people as native views (web: Markdown), from the same token tree as the web
 * (`@canopy/domain/markdown`). Nothing is HTML or a WebView: raw HTML shows as text, links open only http(s) and
 * mailto in the system apps, and images are never loaded (they show as links).
 *
 * `color`: the text colour of the whole message (commentary and reasoning are quieter; tinted bubbles pass their
 * tint, which also colours headings and bold). `breaks`: single newlines break the line (what people type).
 * `elements`: the caller's inline elements over ranges of `text` (mention badges).
 * `streaming`: fade newly mounted blocks and rows. The caller passes only the complete lines it can show.
 */
export const Markdown = memo(function Markdown({
  text,
  color,
  breaks = false,
  streaming = false,
  fencedCodeOnly = false,
  elements,
  selectable = true,
  image,
}: {
  text: string;
  color?: string | undefined;
  breaks?: boolean;
  streaming?: boolean;
  /** Keep prose literal in outgoing bot-chat messages. */
  fencedCodeOnly?: boolean;
  elements?: InlineElements | undefined;
  /** Chat bubbles supply their own long-press Reply/Copy menu. */
  selectable?: boolean;
  image?: (value: GitHubImage) => ReactNode;
}) {
  const c = useColors();
  const ranges = elements?.ranges;
  const render = elements?.render;
  // By the ranges, not the elements: callers build `elements` on every render.
  const marked = useMemo(() => (ranges && ranges.length > 0 ? withSentinels(text, ranges) : undefined), [text, ranges]);
  const source = marked?.text ?? text;
  const tokens = useMemo(() => lexMarkdown(source, breaks), [source, breaks]);
  const ink = color ?? c.body;
  const strong = color ?? c.text;
  const restore = marked?.restore ?? identityRestore;

  const scope = useMemo(
    () => ({
      image,
      selectable,
      ink,
      strong,
      restore,
      render,
    }),
    [image, selectable, ink, strong, restore, render],
  );

  return (
    <MarkdownScopeProvider value={scope}>
      <View style={{ gap: 12 }}>
        {fencedCodeOnly ? (
          <FencedText text={source} tokens={tokens} />
        ) : streaming ? (
          <StreamingBlocks tokens={tokens} />
        ) : (
          <Blocks tokens={tokens} />
        )}
      </View>
    </MarkdownScopeProvider>
  );
});
