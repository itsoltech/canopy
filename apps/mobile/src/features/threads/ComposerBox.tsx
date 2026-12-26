import { type ComponentRef, type ReactNode, type RefObject } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";
import { Skeleton } from "../../ui/Skeleton";
import { styles, useColors } from "../../ui/theme";
import { Icon } from "../../ui/Icon";
import type { Mention, ui } from "@canopy/contracts";
import type { BadgeTone } from "../composer/MessageText";
import { ComposerFold, useComposerMotion } from "../composer/ComposerFold";
import { CitationPreviews } from "../composer/CitationPreviews";
import { useCitationInput } from "../composer/useCitationInput";
import { ComposerInput } from "../composer/ComposerInput";
import type { PlayfulPrompt } from "../playful/PromptDecoration";
import type { ComposerPendingItem } from "@canopy/client-state/composer-pending";
import { composerGeometry } from "../composer/geometry";
import {
  AGENT_SEND_WIDTH,
  QUEUE_SEND_WIDTH,
  SEND_BUTTON_WIDTH,
  SendButtons,
  sendPadding,
  SPLIT_SEND_WIDTH,
} from "./SendButtons";
import { startsWithShellCommand } from "./sandbox";

export interface ComposerBadges {
  onBlur?: () => void;
  mentions: readonly Mention[];
  quotes?: readonly ui.Quote[];
  focusAt?: { current: ((caret: number) => void) | undefined };
  editQuote?: (index: number, quote: ui.Quote) => void;
  removeQuote?: (index: number) => void;
  onSelect: (selection: { start: number; end: number }) => void;
  tone?: (mention: Mention) => BadgeTone;
}

export interface ComposerBoxProps {
  newThread?: boolean;
  text: string;
  /** Draft editors return the caret they already computed for a single character insertion. */
  onChange: (text: string) => void | number;
  prompt?: PlayfulPrompt;
  onSend: () => void;
  /** A question accepts a selected option even when its free-text editor is empty. */
  answerAction?: "continue" | "submit";
  maxInputHeight?: number;
  onAlternate?: () => void;
  primary?: "steer" | "queue";
  onStop?: () => void;
  running?: boolean;
  disabled?: boolean;
  readonly?: boolean;
  /** Thread Stop remains reachable during watch recovery, independently of Send. */
  stopDisabled?: boolean;
  busy?: boolean;
  /** Pinned before the field in inline mode, or to the toolbar's left edge. */
  attachment?: ReactNode;
  controls?: ReactNode;
  /** Independent toolbar control, so it can wrap beside rather than with Attach. */
  contextUsage?: ReactNode;
  /** Draft actions reserve their own height only while their tab is visible. */
  drafts?: ReactNode;
  compact?: boolean;
  pending?: readonly ComposerPendingItem[];
  /** Bot chats keep their one-row pill when expanded; long drafts still grow. */
  inline?: boolean;
  /** Replace the disabled Send action while the draft is empty. */
  emptyAction?: ReactNode;
  beforeSend?: ReactNode;
  onExpand?: () => void;
  /** Keep the toolbar on one non-wrapping row when secondary options live in a sheet. */
  singleLine?: boolean;
  /** Keep a split-send slot across all delivery states. */
  stableSend?: boolean;
  placeholder?: string;
  /** Above the text (attachment chips). */
  top?: ReactNode;
  /** Attached files: a message may be files only. */
  files?: number;
  label?: string;
  badges?: ComposerBadges;
  /** Bot chats treat leading exclamation marks as ordinary text. */
  shellCommands?: boolean;
  shellUnavailable?: string;
  canSend?: boolean;
}

// Native gesture handlers need the whole touch area inside the parent bounds.
const toolbarSend = {
  position: "absolute",
  ...sendPadding,
  end: 10 - sendPadding.paddingEnd,
  gap: 12,
} satisfies ViewStyle;

const splitSend = { width: SPLIT_SEND_WIDTH + sendPadding.paddingStart + sendPadding.paddingEnd, gap: 0 };

export function ComposerBox({
  newThread = false,
  text,
  onChange,
  prompt,
  onSend,
  answerAction,
  maxInputHeight,
  onAlternate,
  primary = "steer",
  onStop,
  running = false,
  disabled,
  readonly,
  stopDisabled,
  busy,
  attachment,
  controls,
  contextUsage,
  drafts,
  compact = false,
  pending,
  inline = false,
  beforeSend,
  emptyAction,
  onExpand,
  singleLine = false,
  stableSend = false,
  placeholder,
  top,
  files = 0,
  label = "Message to your agent",
  badges,
  shellCommands = true,
  shellUnavailable,
  canSend = true,
}: ComposerBoxProps) {
  const citations = useCitationInput(text, badges);
  const empty = !text.trim() && files === 0;
  // A leading "!" runs the text as a shell command on the worker when it is delivered (docs/ui-api.md).
  const shell = shellCommands && startsWithShellCommand(text);
  const shellIssue = shell && (shellUnavailable || text.trim() === "!" || files > 0);
  const stop = running && empty && Boolean(onStop);

  const alternate = running && !empty ? onAlternate : undefined;

  const queue = running && !stop && primary === "queue";
  const sendToAgent = newThread && !running && !shell && !answerAction;

  const sendWidth =
    stableSend || alternate
      ? SPLIT_SEND_WIDTH
      : queue
        ? QUEUE_SEND_WIDTH
        : sendToAgent
          ? AGENT_SEND_WIDTH
          : SEND_BUTTON_WIDTH;

  const unavailable = stop
    ? (stopDisabled ?? (disabled || busy || false))
    : Boolean(disabled || busy || (empty && !answerAction) || !canSend || shellIssue);

  const { progress } = useComposerMotion();

  // The send buttons follow the toolbar's fold; writing keeps both in place (UI thread).
  const sendPosition = useAnimatedStyle(() => ({
    bottom: interpolate(progress.get(), [0, 1], [4, 10]) - sendPadding.paddingVertical,
  }));

  return (
    <View>
      {drafts}
      <ComposerSurface
        {...{ inline, compact, top, shell, onExpand, citations }}
        locked={Boolean(busy || readonly)}
        short={maxInputHeight !== undefined && maxInputHeight < 120}
      >
        {inline && attachment ? <View style={{ padding: 6, flexShrink: 0 }}>{attachment}</View> : null}

        <ComposerInput
          citations={citations}
          text={text}
          onChange={onChange}
          prompt={!disabled && !busy && !readonly && canSend && !shellIssue ? prompt : undefined}
          maxInputHeight={maxInputHeight}
          busy={busy || readonly}
          inline={inline}
          compact={compact}
          pending={pending}
          onExpand={onExpand}
          placeholder={placeholder ?? "Ask anything…"}
          label={label}
          badges={badges}
          sendInset={Math.max(60, sendWidth + 14)}
        />
        {!inline && (
          <ComposerFold open={!compact} expandedHeight={composerGeometry.toolbar} hideWhileWriting={false}>
            <ComposerControls
              {...{ shell, shellUnavailable, files, attachment, contextUsage, singleLine, stableSend }}
              sendWidth={sendWidth}
            >
              {controls}
            </ComposerControls>
          </ComposerFold>
        )}
        <Animated.View
          style={[
            styles.row,
            inline ? { padding: 6, gap: 12, flexShrink: 0 } : [toolbarSend, alternate && splitSend, sendPosition],
          ]}
        >
          {beforeSend}
          {empty && !stop && emptyAction ? (
            emptyAction
          ) : (
            <SendButtons
              hitSlop={inline ? 6 : undefined}
              {...{ sendToAgent, alternate, primary, answerAction, stop, running, busy, unavailable }}
              onSend={stop ? onStop : onSend}
              disabled={stop ? unavailable : disabled}
            />
          )}
        </Animated.View>
      </ComposerSurface>
    </View>
  );
}

function ComposerSurface({
  inline,
  compact,
  top,
  shell,
  onExpand,
  citations,
  locked,
  short,
  children,
}: Pick<ComposerBoxProps, "inline" | "compact" | "top" | "onExpand"> & {
  shell: boolean;
  citations: ReturnType<typeof useCitationInput>;
  locked: boolean;
  short: boolean;
  children: ReactNode;
}) {
  const c = useColors();

  return (
    <View
      onTouchStart={onExpand}
      style={{
        backgroundColor: c.surface,
        borderRadius: inline ? 24 : 16,
        borderWidth: 1,
        borderColor: shell ? c.danger : c.line,
        boxShadow: c.dark ? undefined : "0px 1px 3px #0000001a",
      }}
    >
      {top ? (
        <ComposerFold open={!compact} expandedHeight={0} hideWhileWriting={false}>
          {top}
        </ComposerFold>
      ) : null}
      {citations.previews.length > 0 && (
        <CitationPreviews
          quotes={citations.previews}
          compact={Boolean(compact)}
          short={short}
          disabled={locked}
          edit={citations.edit}
          remove={citations.remove}
        />
      )}
      <View style={inline ? { flexDirection: "row", alignItems: "flex-end" } : undefined}>{children}</View>
      {citations.editor}
    </View>
  );
}

function ComposerControls({
  shell,
  shellUnavailable,
  files,
  attachment,
  contextUsage,
  singleLine,
  stableSend,
  sendWidth,
  children,
}: {
  shell: boolean;
  shellUnavailable?: string;
  files: number;
  attachment: ReactNode;
  contextUsage: ReactNode;
  singleLine: boolean;
  stableSend: boolean;
  sendWidth: number;
  children: ReactNode;
}) {
  const c = useColors();

  const controls = shell ? (
    <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: c.danger, flex: 1 }]}>
      {shellUnavailable ||
        (files > 0 ? "Remove the files to run a shell command." : "Runs as a shell command when delivered.")}
    </Text>
  ) : (
    <>
      {attachment}
      {contextUsage}
      {children}
    </>
  );

  const slot = <View style={{ width: sendWidth, height: SEND_BUTTON_WIDTH, marginLeft: "auto", flexShrink: 0 }} />;

  return (
    <View
      style={[
        styles.row,
        {
          minHeight: composerGeometry.toolbar,
          padding: 10,
          gap: 4,
          rowGap: 0,
          flexWrap: singleLine || stableSend ? "nowrap" : "wrap",
        },
      ]}
    >
      {stableSend ? (
        <View
          style={[
            styles.row,
            {
              flex: 1,
              minWidth: 0,
              minHeight: SEND_BUTTON_WIDTH,
              flexWrap: singleLine ? "nowrap" : "wrap",
              gap: 4,
              rowGap: 0,
            },
          ]}
        >
          {controls}
        </View>
      ) : (
        controls
      )}
      {slot}
    </View>
  );
}

export function ComposerPill({
  icon,
  title,
  accessibilityLabel = title,
  onPress,
  warning = false,
  danger = false,
  leading,
  loadingWidth,
  loading,
  toolbar,
  iconOnly = false,
  triggerRef,
  expanded,
  disabled = false,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  title: string;
  accessibilityLabel?: string;
  onPress: () => void;
  warning?: boolean;
  danger?: boolean;
  leading?: ReactNode;
  loadingWidth?: number;
  loading?: boolean;
  toolbar?: boolean;
  iconOnly?: boolean;
  triggerRef?: RefObject<ComponentRef<typeof View> | null>;
  expanded?: boolean;
  disabled?: boolean;
}) {
  const c = useColors();
  const tone = danger ? c.danger : warning ? c.warning : c.muted;

  return (
    <Skeleton loading={loading} style={{ maxWidth: "100%" }}>
      <Pressable
        ref={triggerRef}
        accessibilityRole="button"
        accessibilityState={{ expanded, disabled }}
        accessibilityLabel={accessibilityLabel}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          minHeight: composerGeometry.secondary,
          width: iconOnly ? 36 : loading ? loadingWidth : undefined,
          justifyContent: iconOnly ? "center" : undefined,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 6,
          borderRadius: 6,
          backgroundColor: pressed ? c.inset : "transparent",
        })}
      >
        {leading ?? <Icon name={icon} size={14} color={tone} />}
        {!iconOnly && (
          <>
            <Text
              numberOfLines={toolbar ? 2 : 1}
              style={[styles.meta, { color: tone, maxWidth: toolbar ? undefined : 140, flexShrink: 1 }]}
            >
              {title}
            </Text>
            <Icon name="chevron-down" size={12} color={disabled ? "transparent" : undefined} />
          </>
        )}
      </Pressable>
    </Skeleton>
  );
}
