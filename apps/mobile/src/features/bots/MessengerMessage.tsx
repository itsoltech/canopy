import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import {
  messengerHeader,
  messengerPreview,
  publicationDateLabel,
  publicationVersion,
  type ChatMessageView,
  type ChatPublication,
} from "@canopy/domain/bot-chat";
import { radius } from "@canopy/ui";
import { connectorMarks } from "@canopy/ui/connector-marks";
import { useAnchoredToggle } from "../../ui/feed-anchor";
import { Icon } from "../../ui/Icon";
import type { PickerAnchor } from "../../ui/PickerPopover";
import { Chevron } from "../../ui/MotionViews";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useTimeLabel } from "../../ui/time";
import { useClock } from "../settings/display";
import { TimelineDisclosure } from "../timeline/TimelineDisclosure";
import { ApprovalRuleLink } from "./ApprovalRuleLink";

/** Remember open messages across virtual row unmounts for the lifetime of this conversation. */
export const OpenMessengerMessages = createContext<Set<string> | null>(null);

type Direction = NonNullable<ChatMessageView["messengerDirection"]>;

function useMessengerDisclosure(id: string) {
  const memory = useContext(OpenMessengerMessages);
  const [open, setOpen] = useState(() => memory?.has(id) ?? false);
  const { header, toggle } = useAnchoredToggle();

  function toggleOpen() {
    toggle(() => {
      if (open) memory?.delete(id);
      else memory?.add(id);
      setOpen(!open);
    });
  }

  return { open, header, toggleOpen };
}

function PublicationRule({ message, rule }: { message: ChatMessageView; rule: NonNullable<ChatPublication["rule"]> }) {
  const c = useColors();
  const type = useTypography();
  const { open, header, toggleOpen } = useMessengerDisclosure(`rule:${message.id}`);

  return (
    <View style={[s.rule, { borderColor: c.line }]}>
      <Animated.View ref={header} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={toggleOpen}
          style={({ pressed }) => [styles.row, s.action, pressed && { backgroundColor: c.pressed }]}
        >
          <Icon name="shield-check" size={14} color={c.muted} />
          <Text style={[type.meta, { color: c.muted, flexShrink: 1 }]}>Allowed by rule</Text>
          <Chevron open={open} vertical size={12} color={c.muted} />
        </Pressable>
      </Animated.View>
      <TimelineDisclosure open={open}>
        <ApprovalRuleLink botId={message.senderId} rule={rule} />
      </TimelineDisclosure>
    </View>
  );
}

function MessengerMark({ provider, direction }: { provider: string | undefined; direction: Direction }) {
  const c = useColors();
  const mark = provider && connectorMarks.get(provider.toLowerCase());

  return mark ? (
    <Svg width={16} height={16} viewBox="0 0 24 24" accessible={false}>
      <Path d={mark} fill={c.soft} />
    </Svg>
  ) : (
    <Icon name={direction === "sent" ? "paper-airplane" : "arrow-down-tray"} color={c.soft} />
  );
}

function PublicationHeader({ publication, at }: { publication: ChatPublication; at: Date }) {
  const c = useColors();
  const { meta, caption } = useTypography();
  const { accountName, provider } = publication;
  const midnight = useTimeLabel((now) => String(new Date(now).setHours(0, 0, 0, 0)), true);
  const day = publicationDateLabel(at, Number(midnight));

  return (
    <View accessible accessibilityRole="header" style={[styles.row, s.header]}>
      <View style={[styles.row, s.destination]}>
        <MessengerMark provider={provider} direction="sent" />
        <Text numberOfLines={2} style={[meta, { flexShrink: 1, color: c.muted }]}>
          <Text style={[weightedFont(meta.fontFamily, "semibold"), { color: c.text }]}>Sent to {provider}</Text>
          {accountName ? ` as ${accountName}` : null}
        </Text>
      </View>
      <Text style={[caption, s.day, { color: c.muted }]}>{day}</Text>
    </View>
  );
}

function PublicationPreview({ preview, time, open }: { preview: string; time: string; open: boolean }) {
  const c = useColors();
  const { small, caption } = useTypography();
  const version = publicationVersion(preview);
  const { fontScale } = useWindowDimensions();
  // Reserve about 11 em for a release identifier. The time moves below it when space runs out.
  const title = { width: small.fontSize * fontScale * 11, flexGrow: 1 };

  return (
    <View style={[styles.row, s.preview]}>
      {version ? (
        <View style={[title, s.release]}>
          {version !== preview && (
            <Text numberOfLines={1} style={[small, s.part, { color: c.text }]}>
              {preview.slice(0, -version.length).trimEnd()}
            </Text>
          )}
          <Text numberOfLines={2} style={[small, s.part, weightedFont(small.fontFamily, "medium"), { color: c.text }]}>
            {version}
          </Text>
        </View>
      ) : (
        <Text numberOfLines={2} style={[small, title, s.part, { color: c.text }]}>
          {preview}
        </Text>
      )}
      <View style={[styles.row, s.trailing]}>
        <Text style={[caption, s.time, { color: c.muted }]}>{time}</Text>
        <Chevron open={open} vertical size={14} color={c.muted} />
      </View>
    </View>
  );
}

function MessengerPreview({
  info,
  direction,
  open,
  preview,
}: {
  info: ReturnType<typeof messengerHeader>;
  direction: Direction;
  open: boolean;
  preview: string;
}) {
  const c = useColors();
  const { small } = useTypography();

  return (
    <>
      <MessengerMark provider={info.provider} direction={direction} />
      <Text
        numberOfLines={open ? undefined : 1}
        style={[
          small,
          weightedFont(small.fontFamily, "semibold"),
          { color: c.text },
          open ? styles.fill : { maxWidth: "50%" },
        ]}
      >
        {open ? info.title : info.author || info.title}
      </Text>
      {!open && (
        <Text numberOfLines={1} style={[small, styles.fill, { color: c.muted }]}>
          {preview}
        </Text>
      )}
    </>
  );
}

export function MessengerMessage({
  ref,
  width = "100%",
  direction,
  message,
  onActions,
  children,
}: {
  ref: PickerAnchor;
  width?: ViewStyle["width"];
  direction: Direction;
  message: ChatMessageView;
  onActions: () => void;
  children: ReactNode;
}) {
  const { open, header, toggleOpen } = useMessengerDisclosure(message.id);
  const c = useColors();
  const type = useTypography();
  const clock = useClock();
  const info = messengerHeader(direction, message.messengerLabel);
  const { publication, at } = message;
  const time = publication && at ? clock.time(at) : "";
  const preview = publication?.preview ?? (open ? "" : messengerPreview(message));

  const label = publication
    ? [info.title + (publication.accountName ? ` as ${publication.accountName}` : ""), preview, time]
    : [info.title, open ? info.context : info.author, preview];

  const details =
    publication || message.text || message.quotes?.length || message.links?.length || message.attachments?.length;

  return (
    <View style={{ width, maxWidth: 576 }}>
      {publication?.first && at && <PublicationHeader publication={publication} at={at} />}
      <View
        style={[
          s.box,
          { borderColor: c.line },
          (!publication || publication.first) && s.first,
          (!publication || publication.last) && s.last,
          publication && { backgroundColor: open ? c.pressed : c.well },
        ]}
      >
        <Animated.View ref={header} collapsable={false}>
          <Pressable
            ref={ref}
            accessibilityRole="button"
            accessibilityLabel={label.filter(Boolean).join(". ")}
            accessibilityState={{ expanded: open }}
            accessibilityActions={[{ name: "longpress", label: "Message actions" }]}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === "longpress") onActions();
            }}
            onPress={toggleOpen}
            onLongPress={onActions}
            style={({ pressed }) => [
              s.button,
              publication && s.publication,
              open && !publication && { backgroundColor: c.well },
              pressed && { backgroundColor: c.pressed },
            ]}
          >
            {publication ? (
              <PublicationPreview preview={preview} time={time} open={open} />
            ) : (
              <View style={styles.row}>
                <MessengerPreview info={info} direction={direction} open={open} preview={preview} />
                <Chevron open={open} size={14} color={c.muted} />
              </View>
            )}
            {!publication && open && info.context ? (
              <Text style={[type.small, { color: c.muted }]}>{info.context}</Text>
            ) : null}
          </Pressable>
        </Animated.View>
        <TimelineDisclosure open={open}>
          {details ? (
            <View style={[s.details, !publication && { paddingTop: 8, borderTopWidth: 1, borderColor: c.line }]}>
              {publication && info.context ? <Text style={[type.meta, { color: c.muted }]}>{info.context}</Text> : null}
              {children}
              {publication?.rule && <PublicationRule message={message} rule={publication.rule} />}
            </View>
          ) : null}
        </TimelineDisclosure>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  rule: { borderTopWidth: StyleSheet.hairlineWidth },
  action: { minHeight: 44, paddingVertical: 6 },
  header: { flexWrap: "wrap", columnGap: 6, rowGap: 0, paddingHorizontal: 2, paddingBottom: 8 },
  destination: { maxWidth: "100%", gap: 6 },
  day: { marginLeft: "auto", textAlign: "right" },
  preview: { flexWrap: "wrap", rowGap: 2 },
  release: { maxWidth: "100%", flexDirection: "row", flexWrap: "wrap", columnGap: 4 },
  part: { maxWidth: "100%" },
  trailing: { marginLeft: "auto" },
  time: { fontVariant: ["tabular-nums"] },
  box: { borderLeftWidth: 1, borderRightWidth: 1, borderTopWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  first: { borderTopWidth: 1, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  last: { borderBottomWidth: 1, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  button: { justifyContent: "center", minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, gap: 4 },
  publication: { minHeight: 48, paddingVertical: 10 },
  details: { gap: 8, paddingBottom: 8, paddingHorizontal: 12 },
});
