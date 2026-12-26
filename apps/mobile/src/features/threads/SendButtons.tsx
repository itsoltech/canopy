import { usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, I18nManager, Text, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { PickerSheet } from "../../ui/Picker";
import { font, styles, useColors } from "../../ui/theme";
import { Icon } from "../../ui/Icon";
import { useComposerMotion } from "../composer/ComposerFold";

/** The split Steer / Queue button's width; the toolbar keeps this room beside it. */
export const SPLIT_SEND_WIDTH = 108;
export const SEND_BUTTON_WIDTH = 36;
export const QUEUE_SEND_WIDTH = 88;
export const AGENT_SEND_WIDTH = 112;

// Use the 4 dp gap beside the controls and 8 dp of the outer padding for a 48 dp target.
export const sendPadding = { paddingStart: 4, paddingEnd: 8, paddingVertical: 6 };

function sendInsets(start: number, end: number) {
  const [left, right] = I18nManager.isRTL ? [end, start] : [start, end];

  return { top: sendPadding.paddingVertical, bottom: sendPadding.paddingVertical, left, right };
}

const sendHitSlop = sendInsets(sendPadding.paddingStart, sendPadding.paddingEnd);
const primaryHitSlop = sendInsets(sendPadding.paddingStart, 0);
const menuHitSlop = sendInsets(1, sendPadding.paddingEnd); // Include the divider without overlapping the primary action.

/**
 * Send, or stop when a running turn's field is empty (web: ComposerBox). While a turn runs and there is a message,
 * the split button of the web (SteerSendButton): its main part does the preferred way, steer into the running turn
 * or queue for the next one (holding it does the other), and the chevron offers both with what each does.
 */
export function SendButtons({
  sendToAgent = false,
  hitSlop,
  alternate,
  primary,
  answerAction,
  onSend,
  stop,
  running,
  disabled,
  busy,
  unavailable,
}: {
  sendToAgent?: boolean;
  hitSlop?: number | undefined;
  alternate?: () => void;
  primary: "steer" | "queue";
  answerAction?: "continue" | "submit";
  onSend?: () => void;
  stop: boolean;
  running: boolean;
  disabled?: boolean;
  busy?: boolean;
  unavailable: boolean;
}) {
  const split = Boolean(running && alternate && onSend);
  const anchor = usePickerAnchor();
  const [menu, setMenu] = useState(false);
  const selection = useRef<"steer" | "queue" | undefined>(undefined);
  const { onSendMenu } = useComposerMotion();
  useEffect(() => () => onSendMenu?.(false), [onSendMenu]);

  const actions = split ? (
    <SplitSend
      anchor={anchor}
      primary={primary}
      onSend={onSend}
      onAlternate={alternate}
      busy={busy}
      unavailable={unavailable}
      onMore={() => {
        onSendMenu?.(true);
        setMenu(true);
      }}
    />
  ) : (
    <SendAction
      {...{ sendToAgent, hitSlop, primary, answerAction, onSend, stop, running, disabled, busy, unavailable }}
    />
  );

  return (
    <>
      {actions}
      <PickerSheet
        anchor={anchor}
        title="How to send"
        visible={menu}
        onClose={() => setMenu(false)}
        onSelect={(way) => {
          selection.current = way;
        }}
        onDismiss={() => {
          const way = selection.current;
          selection.current = undefined;

          if (way && !unavailable) (way === primary ? onSend : (alternate ?? onSend))?.();
          onSendMenu?.(false);
        }}
        sections={sendChoices}
      />
    </>
  );
}

function SendAction({
  sendToAgent,
  hitSlop,
  primary,
  answerAction,
  onSend,
  stop,
  running,
  disabled,
  busy,
  unavailable,
}: {
  sendToAgent: boolean;
  hitSlop: number | undefined;
  primary: "steer" | "queue";
  answerAction?: "continue" | "submit";
  onSend: (() => void) | undefined;
  stop: boolean;
  running: boolean;
  disabled: boolean | undefined;
  busy: boolean | undefined;
  unavailable: boolean;
}) {
  const c = useColors();

  const queue = running && !stop && primary === "queue";
  const ink = unavailable ? c.faint : stop ? c.background : c.onAccent;

  const label =
    answerAction === "continue"
      ? "Continue"
      : answerAction
        ? "Submit answer"
        : sendToAgent
          ? "Send to agent"
          : "Send message";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={stop ? "Stop the turn" : queue ? "Queue for the next turn" : label}
      accessibilityState={{ busy: busy && !stop, disabled: unavailable }}
      hitSlop={hitSlop ?? sendHitSlop}
      disabled={unavailable}
      onPress={onSend}
      style={({ pressed }) => ({
        width: queue ? QUEUE_SEND_WIDTH : sendToAgent ? AGENT_SEND_WIDTH : SEND_BUTTON_WIDTH,
        height: 36,
        borderRadius: 18,
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "row",
        paddingHorizontal: queue ? 12 : sendToAgent ? 8 : undefined,
        gap: 6,
        backgroundColor: disabled || unavailable ? c.line : stop ? c.text : pressed ? c.actionPressed : c.action,
      })}
    >
      {busy && !stop ? (
        <ActivityIndicator size="small" color={c.muted} />
      ) : sendToAgent ? (
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          style={[styles.meta, { fontFamily: font.medium, color: ink, flexShrink: 1 }]}
        >
          {label}
        </Text>
      ) : (
        <Icon
          name={stop ? "stop" : queue ? "queue-list" : answerAction === "continue" ? "chevron-right" : "arrow-up"}
          color={ink}
          size={queue ? 16 : 18}
        />
      )}
      {queue && (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.meta, { fontFamily: font.medium, color: ink, flexShrink: 1 }]}
        >
          Queue
        </Text>
      )}
    </Pressable>
  );
}

function SplitSend({
  anchor,
  primary,
  onSend,
  onAlternate,
  busy,
  unavailable,
  onMore,
}: {
  primary: "steer" | "queue";
  onSend: (() => void) | undefined;
  onAlternate: (() => void) | undefined;
  busy: boolean | undefined;
  anchor: PickerAnchor;
  onMore: () => void;
  unavailable: boolean;
}) {
  const c = useColors();
  const steerFirst = primary === "steer";
  const ink = unavailable ? c.faint : c.onAccent;

  const half = (pressed: boolean) => ({
    height: 36,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    backgroundColor: unavailable ? c.line : pressed ? c.actionPressed : c.action,
  });

  return (
    <>
      <Pressable
        hitSlop={primaryHitSlop}
        accessibilityRole="button"
        accessibilityLabel={steerFirst ? "Steer into the running turn" : "Queue for the next turn"}
        accessibilityState={{ busy, disabled: unavailable }}
        accessibilityHint={`Hold to ${steerFirst ? "queue it for the next turn" : "steer it into the running turn"}.`}
        disabled={unavailable}
        onPress={onSend}
        onLongPress={onAlternate}
        style={({ pressed }) => [
          half(pressed),
          { borderTopStartRadius: 18, borderBottomStartRadius: 18, flex: 1, gap: 5, paddingLeft: 10, paddingRight: 7 },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={ink} style={{ width: 16, height: 16 }} />
        ) : (
          <Icon name={steerFirst ? "arrow-up" : "queue-list"} color={ink} />
        )}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.meta, { fontFamily: font.medium, color: ink, flexShrink: 1 }]}
        >
          {steerFirst ? "Steer" : "Queue"}
        </Text>
      </Pressable>
      <View pointerEvents="none" style={{ width: 1, height: 36, backgroundColor: unavailable ? c.line : c.action }}>
        <View style={{ marginTop: 10, height: 16, backgroundColor: `${c.onAccent}4d` }} />
      </View>
      <Pressable
        hitSlop={menuHitSlop}
        accessibilityRole="button"
        ref={anchor}
        accessibilityLabel="More ways to send"
        disabled={unavailable}
        onPress={onMore}
        style={({ pressed }) => [
          half(pressed),
          { borderTopEndRadius: 18, borderBottomEndRadius: 18, paddingLeft: 7, paddingRight: 10 },
        ]}
      >
        <Icon name="chevron-down" size={14} color={ink} />
      </Pressable>
    </>
  );
}

const sendChoices = [
  {
    options: [
      {
        value: "steer" as const,
        label: "Steer into this turn",
        description: "Joins the turn the agent is working on now.",
        icon: "arrow-turn-down-right" as const,
      },
      {
        value: "queue" as const,
        label: "Queue for the next turn",
        description: "Waits and runs as the next turn.",
        icon: "queue-list" as const,
      },
    ],
  },
];
