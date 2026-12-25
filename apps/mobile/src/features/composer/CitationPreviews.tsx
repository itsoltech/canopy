import { useMemo, useRef, type ComponentRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { citationHasMarkdown, citationLabel } from "@canopy/domain";
import { IconButton } from "../../ui/Button";
import { styles, useColors } from "../../ui/theme";
import { ComposerFold } from "./ComposerFold";

interface Actions {
  disabled: boolean;
  edit: (quote: ui.Quote) => void;
  remove: (quote: ui.Quote) => void;
}

export function CitationPreviews({
  quotes,
  compact,
  short,
  ...actions
}: Actions & {
  quotes: readonly ui.Quote[];
  compact: boolean;
  short: boolean;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const previous = useRef(0);

  return (
    <ComposerFold open={!compact} expandedHeight={0} hideWhileWriting={false}>
      <ScrollView
        ref={scroll}
        onContentSizeChange={() => {
          if (quotes.length > previous.current) scroll.current?.scrollToEnd({ animated: false });
          previous.current = quotes.length;
        }}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        persistentScrollbar
        style={{ maxHeight: short ? 54 : 114, marginTop: 10, marginHorizontal: 12 }}
        contentContainerStyle={{ gap: 6 }}
      >
        {quotes.map((quote) => (
          <Preview key={quote.start} quote={quote} {...actions} />
        ))}
      </ScrollView>
    </ComposerFold>
  );
}

function Preview({ quote, disabled, edit, remove }: Actions & { quote: ui.Quote }) {
  const c = useColors();
  const markdown = citationHasMarkdown(quote);
  const passage = useMemo(() => citationLabel(quote.text, 240, markdown) || quote.text.trim(), [quote.text, markdown]);
  const label = quote.pullRequest ? `⑂ @${quote.sourceAuthor || "GitHub"} · ${passage}` : passage;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderLeftWidth: 3,
        borderLeftColor: c.accent,
        backgroundColor: c.recess,
        borderRadius: 8,
        overflow: "hidden",
        paddingRight: 6,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Edit quote: ${label}`}
        disabled={disabled}
        onPress={() => edit(quote)}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          minHeight: 54,
          justifyContent: "center",
          paddingHorizontal: 10,
          paddingVertical: 7,
          backgroundColor: pressed ? c.pressed : undefined,
        })}
      >
        <Text style={[styles.meta, { color: c.soft }]} numberOfLines={2} ellipsizeMode="tail">
          {label}
        </Text>
      </Pressable>
      <IconButton
        label={`Remove quote: ${label}`}
        icon="x-mark"
        size="sm"
        disabled={disabled}
        onPress={() => remove(quote)}
      />
    </View>
  );
}
