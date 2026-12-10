import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import type { LinkView } from "@canopy/domain/bot-chat";
import { safeHref } from "@canopy/domain/markdown";
import type { IconName } from "@canopy/ui/icons";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { toast } from "../../ui/Toast";

const icons: Record<LinkView["kind"], IconName> = {
  pull_request: "code-bracket",
  issue: "exclamation-circle",
  commit: "link",
  web: "globe-alt",
};

export function ChatMessageLinks({ links, end = false }: { links?: readonly LinkView[] | undefined; end?: boolean }) {
  if (!links?.length) return null;

  return (
    <View style={[s.list, { justifyContent: end ? "flex-end" : "flex-start" }]}>
      {links.map((link, index) => (
        <LinkChip key={`${link.url}:${index}`} link={link} />
      ))}
    </View>
  );
}

function LinkChip({ link }: { link: LinkView }) {
  const c = useColors();
  const type = useTypography();
  const href = safeHref(link.url);
  const subtitle = link.subtitle ?? (href ? new URL(href).host : undefined);
  const label = [link.title, subtitle].filter(Boolean).join(", ");
  const chip = [styles.row, s.chip, { borderColor: c.ring, backgroundColor: c.control }];

  const content = (
    <>
      <Icon name={icons[link.kind]} color={link.kind === "pull_request" ? c.success : c.icon} />
      <Text
        numberOfLines={1}
        style={[type.small, weightedFont(type.small.fontFamily, "medium"), s.title, { color: c.text }]}
      >
        {link.title}
      </Text>
      {subtitle ? (
        <Text numberOfLines={1} style={[type.small, s.subtitle, { color: c.muted }]}>
          {subtitle}
        </Text>
      ) : null}
      {href && <Icon name="arrow-top-right-on-square" size={14} color={c.faint} />}
    </>
  );

  if (!href) {
    return (
      <View accessible accessibilityLabel={label} style={chip}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint={href}
      onPress={() => void Linking.openURL(href).catch(() => toast("Could not open the link. Try again."))}
      style={({ pressed }) => [chip, pressed && { backgroundColor: c.controlPressed }]}
    >
      {content}
    </Pressable>
  );
}

const s = StyleSheet.create({
  list: { alignSelf: "stretch", flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  chip: { maxWidth: "100%", minHeight: 44, borderRadius: 8, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6 },
  title: { flexShrink: 1 },
  subtitle: { flexShrink: 1, maxWidth: "40%" },
});
