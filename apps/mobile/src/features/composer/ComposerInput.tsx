import { useContext } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";
import { inputTypography, TextInput } from "../../ui/TextInput";
import { styles, useColors } from "../../ui/theme";
import { CompactNotice, usePromptDecoration } from "../playful/PromptDecoration";
import type { ComposerBoxProps } from "../threads/ComposerBox";
import { MessageSpans } from "./MessageText";
import { useComposerMotion } from "./ComposerFold";
import { useChatInputID } from "./ChatKeyboard";
import { useKeyboardBlur } from "./useKeyboardBlur";
import { compactInputHeight, composerGeometry, threadComposerHeight } from "./geometry";
import { ComposerLayoutMotion } from "./ComposerCoverage";
import { ComposerPending } from "./ComposerPending";
import type { useCitationInput } from "./useCitationInput";

type Props = Pick<
  ComposerBoxProps,
  | "text"
  | "onChange"
  | "prompt"
  | "busy"
  | "inline"
  | "threadDock"
  | "compact"
  | "pending"
  | "onExpand"
  | "placeholder"
  | "label"
  | "badges"
  | "maxInputHeight"
> & { sendInset?: number; citations: ReturnType<typeof useCitationInput> };

const expandedPadding = { top: 14, bottom: 12 };

function useInputFrame(
  inline: boolean | undefined,
  sendInset: number,
  maxInputHeight: number | undefined,
  threadDock: Props["threadDock"],
) {
  const { progress } = useComposerMotion();
  const { dockSpace } = useContext(ComposerLayoutMotion) ?? {};

  return useAnimatedStyle(() => {
    const t = progress.get();

    // A bot's inline field grows at its native line breaks and scrolls inside this cap.
    if (inline) return { minHeight: 48, maxHeight: interpolate(t, [0, 1], [48, 160]) };

    // Let long drafts scroll inside the space above the toolbar and the access button.
    const spare = threadDock && dockSpace ? dockSpace.get() - threadComposerHeight : Infinity;
    const limit = maxInputHeight ?? Math.min(160, compactInputHeight + Math.max(0, spare));
    const max = interpolate(t, [0, 1], [compactInputHeight, limit]);
    const extraPadding = threadDock ? 0 : t;
    const min = interpolate(extraPadding, [0, 1], [compactInputHeight, composerGeometry.input]);

    return {
      minHeight: min,
      maxHeight: max,
      paddingRight: interpolate(t, [0, 1], [sendInset, 16]),
      paddingTop: interpolate(extraPadding, [0, 1], [10, expandedPadding.top]),
      paddingBottom: interpolate(extraPadding, [0, 1], [10, expandedPadding.bottom]),
    };
  });
}

export function ComposerInput({
  text,
  onChange,
  prompt,
  busy,
  inline,
  threadDock,
  compact,
  pending = [],
  onExpand,
  placeholder: regularPlaceholder,
  label,
  badges,
  citations,
  sendInset = 60,
  maxInputHeight,
}: Props) {
  const c = useColors();
  const { onFocus } = useComposerMotion();
  const { input, edit, offset, onSelect } = citations;
  const nativeID = useChatInputID();
  const value = { text, mentions: badges?.mentions ?? [], quotes: badges?.quotes };
  const accent = usePromptDecoration(prompt, value, compact, offset, onSelect);
  const placeholder = accent.example ?? regularPlaceholder;
  const customPlaceholder = Boolean(badges || inline);
  useKeyboardBlur(input);

  const expand = () => {
    onExpand?.();
    input.current?.focus();
  };

  const fold = useInputFrame(inline, sendInset, maxInputHeight, threadDock);

  return (
    <Animated.View
      onTouchStart={compact ? expand : undefined}
      style={[{ flexDirection: "row", gap: 8 }, inline ? { flex: 1, paddingHorizontal: 2 } : { paddingLeft: 16 }, fold]}
    >
      {compact && pending.length ? <ComposerPending items={pending} onExpand={expand} /> : null}
      <View style={{ flex: 1, minWidth: 0, justifyContent: inline ? "center" : undefined }}>
        {inline && (
          <Pressable accessible={false} focusable={false} onPress={expand} style={{ position: "absolute", inset: 0 }} />
        )}
        <TextInput
          {...accent.hints.events}
          nativeID={nativeID}
          ref={input}
          accessibilityLabel={label}
          accessibilityHint={customPlaceholder && placeholder !== label ? placeholder : undefined}
          accessibilityElementsHidden={compact}
          importantForAccessibility={compact ? "no-hide-descendants" : "auto"}
          value={badges ? undefined : text}
          onChangeText={(next) => {
            accent.hints.close();
            onExpand?.();
            const reply = citations.withPreviews(next);
            const caret = onChange(reply);

            if (caret) accent.typed(reply, caret);
          }}
          onFocus={() => {
            onExpand?.();
            onFocus(true);
          }}
          onBlur={() => {
            accent.hints.close();
            onFocus(false);
            badges?.onBlur?.();
          }}
          editable={!busy}
          multiline
          maxLength={Math.max(0, 32000 - offset)}
          placeholder={customPlaceholder ? undefined : placeholder}
          placeholderTextColor={c.faint}
          style={[
            styles.body,
            {
              // Keep the text's intrinsic height as the flex basis so new lines use the spare room first.
              flexGrow: inline ? 0 : 1,
              flexShrink: 1,
              paddingHorizontal: 0,
              paddingVertical: inline ? 6 : 0,
              color: c.text,
              textAlignVertical: "top",
              opacity: compact ? 0 : 1,
            },
          ]}
        >
          {badges ? (
            <MessageSpans
              value={value}
              from={offset}
              tone={badges.tone}
              onQuote={edit}
              renderText={accent.hints.renderText}
            />
          ) : null}
        </TextInput>
        {compact ? (
          <CompactPreview
            inline={inline}
            text={citations.compactText()}
            label={label}
            placeholder={placeholder}
            notice={accent.notice}
            onExpand={expand}
          />
        ) : customPlaceholder && text.length === offset ? (
          <ComposerPlaceholder inline={inline} placeholder={placeholder} brief={Boolean(accent.example)} />
        ) : null}
      </View>
      {accent.hints.panel}
      {accent.decoration}
    </Animated.View>
  );
}

function ComposerPlaceholder({
  inline,
  placeholder,
  brief,
}: Pick<Props, "inline" | "placeholder"> & { brief: boolean }) {
  const c = useColors();

  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", inset: 0, justifyContent: inline ? "center" : undefined }}
    >
      <Text
        accessible={false}
        numberOfLines={inline || brief ? 1 : 2}
        adjustsFontSizeToFit={brief}
        ellipsizeMode="tail"
        style={[styles.body, inputTypography, { color: c.faint }]}
      >
        {placeholder}
      </Text>
    </View>
  );
}

function CompactPreview({
  inline,
  text,
  label,
  placeholder,
  onExpand,
  notice,
}: Pick<Props, "inline" | "text" | "label" | "placeholder" | "onExpand"> & {
  notice?: ReturnType<typeof usePromptDecoration>["notice"];
}) {
  const c = useColors();
  const aside = !text && notice;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        text ? `${label}: ${text}` : aside ? `${aside.text} ${aside.kind === "idle" ? "Back to work" : label}` : label
      }
      accessibilityHint="Expand message"
      onPress={onExpand}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: aside ? -10 : 0,
        bottom: aside ? -10 : 0,
        justifyContent: inline || aside ? "center" : undefined,
      }}
    >
      {aside ? (
        <CompactNotice quote={aside} />
      ) : (
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[styles.body, inputTypography, { color: text ? c.text : c.faint }]}
        >
          {text ? text.split("\n")[0] : placeholder}
        </Text>
      )}
    </Pressable>
  );
}
