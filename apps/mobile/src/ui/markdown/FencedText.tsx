import type { ReactNode } from "react";
import { Text } from "react-native";
import type { Token } from "marked";
import { isToken } from "@canopy/domain/markdown";
import { useTypography } from "../theme";
import { CodeFence } from "./CodeFence";
import { Plain } from "./Inline";
import { useMarkdownScope } from "./scope";

/** Outgoing chat prose keeps its literal punctuation and line breaks around fenced code. */
export function FencedText({ text, tokens }: { text: string; tokens: readonly Token[] }) {
  const { ink, restore, selectable } = useMarkdownScope();
  const type = useTypography();
  const blocks: ReactNode[] = [];
  let prose = "";
  let afterClosingLine = false;

  function appendText(raw: string) {
    const value = afterClosingLine ? raw.replace(/^\n/, "") : raw;

    if (value)
      blocks.push(
        <Text key={blocks.length} selectable={selectable} style={[type.body, { color: ink }]}>
          <Plain text={value} />
        </Text>,
      );
  }

  for (const token of tokens) {
    if (isToken(token, "code") && token.codeBlockStyle !== "indented") {
      appendText(prose.replace(/\n$/, ""));
      blocks.push(<CodeFence key={blocks.length} code={restore(token.text)} lang={token.lang} opaque />);
      afterClosingLine = !token.raw.endsWith("\n");
      prose = "";
    } else {
      prose += token.raw;
    }
  }

  appendText(blocks.length ? prose : text);

  return blocks;
}
