import { Pressable, Text, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { inputTypography, TextInput } from "../../ui/TextInput";
import { styles, useColors } from "../../ui/theme";
import type { ComposerBoxProps } from "../threads/ComposerBox";
import { MessageSpans } from "./MessageText";
import { useComposerMotion } from "./ComposerFold";
import { useChatInputID } from "./ChatKeyboard";
import { useKeyboardBlur } from "./useKeyboardBlur";
import { compactInputHeight, composerGeometry } from "./geometry";
import { ComposerPending } from "./ComposerPending";
import { useCitationInput } from "./useCitationInput";

type Props = Pick<
  ComposerBoxProps,
  | "text"
  | "onChange"
  | "busy"
  | "inline"
  | "compact"
  | "pending"
  | "onExpand"
  | "placeholder"
  | "label"
  | "badges"
  | "triggers"
> & { sendInset?: number };

const expandedPadding = { top: 14, bottom: 12 };

export function ComposerInput({
  text,
  onChange,
  busy,
  inline,
  compact,
  pending = [],
  onExpand,
  placeholder,
  label,
  badges,
  triggers,
  sendInset = 60,
}: Props) {
  const c = useColors();
  const { progress, writing, room, onFocus } = useComposerMotion();
  const { input, edit, editor } = useCitationInput(badges);
  const nativeID = useChatInputID();
  useKeyboardBlur(input);

  const lines = useSharedValue(0);
  const resting = useSharedValue(0);

  const expand = () => {
    onExpand?.();
    input.current?.focus();
  };

  // Only the overlay resizes. Writing keeps the room given to the input by the folding controls.
  const fold = useAnimatedStyle(() => {
    const t = progress.get();

    // A bot's inline field grows at its native line breaks and scrolls inside this cap.
    if (inline) return { minHeight: 48, maxHeight: interpolate(t, [0, 1], [48, 160]) };

    const writes = writing.get() * t;
    const padTop = interpolate(t, [0, 1], [10, expandedPadding.top]);
    const padBottom = interpolate(t, [0, 1], [10, expandedPadding.bottom]);
    const max = interpolate(t, [0, 1], [compactInputHeight, 160]);
    const min = interpolate(t, [0, 1], [compactInputHeight, composerGeometry.input]);

    const natural = Math.min(max, Math.max(min, lines.get() + padTop + padBottom));

    const writingSize = Math.max(natural, resting.get() + room.get());

    return {
      minHeight: natural + (writingSize - natural) * writes,
      maxHeight: max + room.get() * writes,
      paddingRight: interpolate(t, [0, 1], [sendInset, 16]),
      paddingTop: padTop,
      paddingBottom: padBottom,
    };
  });

  return (
    <Animated.View
      onTouchStart={compact ? expand : undefined}
      style={[{ flexDirection: "row", gap: 8 }, inline ? { flex: 1, paddingHorizontal: 2 } : { paddingLeft: 16 }, fold]}
    >
      {compact && pending.length ? <ComposerPending items={pending} onExpand={expand} /> : null}
      <View style={{ flex: 1, minWidth: 0, justifyContent: inline ? "center" : undefined }}>
        {/* The field keeps its intrinsic height; the remaining writing room still accepts taps. */}
        <Pressable accessible={false} focusable={false} onPress={expand} style={{ position: "absolute", inset: 0 }} />
        <TextInput
          nativeID={nativeID}
          ref={input}
          onContentSizeChange={inline ? undefined : (event) => lines.set(event.nativeEvent.contentSize.height)}
          accessibilityLabel={label}
          accessibilityElementsHidden={compact}
          importantForAccessibility={compact ? "no-hide-descendants" : "auto"}
          value={badges ? undefined : text}
          onChangeText={(next) => {
            onExpand?.();
            onChange(next);
          }}
          onFocus={() => {
            // A rapid refocus must not capture the extra room from an unfinished blur animation.
            if (!inline)
              resting.set(
                Math.min(
                  160,
                  Math.max(composerGeometry.input, lines.get() + expandedPadding.top + expandedPadding.bottom),
                ),
              );
            onExpand?.();
            onFocus(true);
          }}
          onBlur={() => {
            onFocus(false);
            badges?.onBlur?.();
          }}
          onSelectionChange={badges ? (event) => badges.onSelect(event.nativeEvent.selection) : undefined}
          editable={!busy}
          multiline
          maxLength={32000}
          placeholder={triggers || inline ? undefined : placeholder}
          accessibilityHint={triggers || inline ? placeholder : undefined}
          placeholderTextColor={c.faint}
          style={[
            styles.body,
            {
              // Stretching to fill the writing room can feed that height back through onContentSizeChange.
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
              value={{ text, mentions: badges.mentions, quotes: badges.quotes }}
              tone={badges.tone}
              onQuote={edit}
            />
          ) : null}
        </TextInput>
        {compact ? (
          <CompactPreview inline={inline} text={text} label={label} placeholder={placeholder} onExpand={expand} />
        ) : (triggers || inline) && !text ? (
          <ComposerPlaceholder inline={inline} placeholder={placeholder} />
        ) : null}
      </View>
      {editor}
    </Animated.View>
  );
}

function ComposerPlaceholder({ inline, placeholder }: Pick<Props, "inline" | "placeholder">) {
  const c = useColors();

  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", inset: 0, justifyContent: inline ? "center" : undefined }}
    >
      <Text
        accessible={false}
        numberOfLines={inline ? 1 : 2}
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
}: Pick<Props, "inline" | "text" | "label" | "placeholder" | "onExpand">) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text ? `${label}: ${text}` : label}
      accessibilityHint="Expand message"
      onPress={onExpand}
      style={{ position: "absolute", inset: 0, justifyContent: inline ? "center" : undefined }}
    >
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={[styles.body, inputTypography, { color: text ? c.text : c.faint }]}
      >
        {text ? text.split("\n")[0] : placeholder}
      </Text>
    </Pressable>
  );
}
