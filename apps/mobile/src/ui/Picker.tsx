import { useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { TextInput } from "./TextInput";
import type { IconName } from "@canopy/ui/icons";
import { Icon } from "./Icon";
import { Overlay } from "./Overlay";
import { SheetDragArea } from "./SheetDragArea";
import { font, styles, useColors, useTypography, weightedFont, type Colors } from "./theme";
import { Skeleton } from "./Skeleton";
import { StatusDot } from "./Badge";
import { useMinimumTouchTarget, useSettingsDensity } from "./density";
import { useKeyboardFrame } from "./KeyboardWindow";

export interface PickerOption<T> {
  value: T;
  label: string;
  accessibilityLabel?: string;
  /** Muted disambiguation shown only in the open picker. */
  suffix?: string;
  online?: boolean;
  /** Local typography choices preview in their own face. */
  fontFamily?: string;
  description?: string;
  icon?: IconName;
  /** Replaces the icon (provider logo, project mark). */
  leading?: ReactNode;
  /** A quiet tag after the label ("Default", "Offline"). */
  badge?: string;
  tone?: "warning" | "danger";
  disabled?: boolean;
  /** An offline item that can still be selected for reading or filtering. */
  muted?: boolean;
  /** Extra words the search matches (paths, ids). */
  keywords?: string;
  /** Permission scopes must remain fully visible before the owner chooses one. */
  wrapLabel?: boolean;
  /** Independent control beside the option; tapping it does not select or close the picker. */
  accessory?: ReactNode;
}

export interface PickerSection<T> {
  /** Stable identity when separate projects or computers have the same display name. */
  id?: string;
  title?: string;
  wrapTitle?: boolean;
  separator?: boolean;
  options: PickerOption<T>[];
}

interface PickerSheetProps<T> {
  title: string;
  visible: boolean;
  onClose: () => void;
  /** Use for actions that present native UI after this picker closes. */
  onDismiss?: () => void;
  sections: PickerSection<T>[];
  value?: T;
  /** Checklist mode: the checked values. */
  selected?: readonly T[];
  onSelect: (value: T) => void;
  /** Placeholder of the search field; without it there is no search. */
  search?: string;
  searchAction?: ReactNode;
  note?: string;
  header?: ReactNode;
  belowSearch?: ReactNode;
  footer?: ReactNode;
  /** While the software keyboard is up, give the list the space used by secondary controls. */
  focusOnSearchResults?: boolean;
  query?: string;
  /** Observe search text when the caller needs to expand the search scope. */
  onQueryChange?: (query: string) => void;
  closeOnSelect?: boolean;
}

/**
 * One picker for every choice in the app: a compact sheet (centered card on wide windows) with optional
 * search, section headers and a check on the current value. Choosing closes it. Without `value` it is an
 * action menu. With `selected` it is a checklist: rows toggle and the sheet stays open; `header` sits above
 * the search (an "All" switch).
 */
export function PickerSheet<T>({
  title,
  visible,
  onClose,
  onDismiss,
  sections,
  value,
  selected,
  onSelect,
  search,
  searchAction,
  note,
  header,
  belowSearch,
  footer,
  focusOnSearchResults = false,
  query: controlledQuery,
  onQueryChange,
  closeOnSelect = true,
}: PickerSheetProps<T>) {
  const c = useColors();
  const [localQuery, setQuery] = useState("");
  const query = controlledQuery ?? localQuery;
  const words = query.trim().toLowerCase();

  const shown = sections
    .map((section) => ({
      ...section,
      options: words
        ? section.options.filter((o) =>
            `${o.label} ${o.description ?? ""} ${o.badge ?? ""} ${o.keywords ?? ""} ${section.title ?? ""}`
              .toLowerCase()
              .includes(words),
          )
        : section.options,
    }))
    .filter((section) => section.options.length > 0);

  function changeQuery(next: string) {
    if (controlledQuery === undefined) setQuery(next);
    onQueryChange?.(next);
  }

  function close() {
    changeQuery("");
    onClose();
  }

  return (
    <Overlay visible={visible} onClose={close} onDismiss={onDismiss} label={title}>
      <SheetDragArea style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
        <Text accessibilityRole="header" style={[styles.overlayHeading, { color: c.muted }]}>
          {title}
        </Text>
      </SheetDragArea>
      {header}
      {search && <SearchField value={query} onChange={changeQuery} placeholder={search} action={searchAction} />}
      {focusOnSearchResults && belowSearch ? <HideWithKeyboard>{belowSearch}</HideWithKeyboard> : belowSearch}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 4 }}
        style={{ flexGrow: 0 }}
      >
        {shown.map((section, index) => (
          <View key={section.id ?? section.title ?? index} accessibilityRole="list">
            {index > 0 && section.separator && (
              <View style={{ height: 1, marginVertical: 4, marginHorizontal: 8, backgroundColor: c.rule }} />
            )}
            {section.title ? (
              <Text
                accessibilityRole="header"
                numberOfLines={section.wrapTitle ? undefined : 1}
                style={[
                  styles.overlayHeading,
                  { color: c.muted, paddingHorizontal: 8, paddingTop: 6, paddingBottom: 2 },
                ]}
              >
                {section.title}
              </Text>
            ) : index > 0 ? (
              <View style={{ height: 1, marginVertical: 4, marginHorizontal: 8, backgroundColor: c.rule }} />
            ) : null}
            {section.options.map((option) => (
              <PickerRow
                key={String(option.value)}
                option={option}
                selected={selected ? selected.includes(option.value) : value !== undefined && option.value === value}
                checkable={selected ? "checkbox" : value !== undefined ? "radio" : false}
                onPress={() => {
                  if (!selected && closeOnSelect) close();
                  onSelect(option.value);
                }}
              />
            ))}
          </View>
        ))}
        {!shown.length && (
          <Text style={[styles.overlayMeta, { color: c.muted, padding: 12 }]}>
            {words ? `Nothing matches “${query.trim()}”.` : "Nothing to choose yet."}
          </Text>
        )}
        {note ? <Text style={[styles.overlayMeta, { color: c.muted, padding: 12 }]}>{note}</Text> : null}
      </ScrollView>
      {focusOnSearchResults && footer ? <HideWithKeyboard>{footer}</HideWithKeyboard> : footer}
    </Overlay>
  );
}

function HideWithKeyboard({ children }: { children: ReactNode }) {
  const keyboard = useKeyboardFrame();
  const style = useAnimatedStyle(() => ({ display: keyboard.height.get() < -60 ? "none" : "flex" }));

  return <Animated.View style={style}>{children}</Animated.View>;
}

function toneColor(c: Colors, tone: PickerOption<unknown>["tone"]) {
  return tone === "danger" ? c.danger : tone === "warning" ? c.warning : undefined;
}

export function PickerRow<T>({
  option,
  selected,
  checkable,
  buttonRef,
  onPress,
}: {
  option: PickerOption<T>;
  selected: boolean;
  checkable: "radio" | "checkbox" | false;
  buttonRef?: RefObject<ComponentRef<typeof View> | null>;
  onPress: () => void;
}) {
  const c = useColors();
  const tone = toneColor(c, option.tone);
  const touchTarget = useMinimumTouchTarget();

  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Pressable
        ref={buttonRef}
        accessibilityRole={checkable || "menuitem"}
        accessibilityState={{ selected, checked: checkable ? selected : undefined, disabled: option.disabled }}
        accessibilityLabel={[option.accessibilityLabel ?? option.label, option.suffix, option.badge, option.description]
          .filter(Boolean)
          .join(", ")}
        disabled={option.disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          // Web: a listbox option. Touch rows stay 44 dp; the check, not a fill, marks the choice.
          minHeight: touchTarget,
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 8,
          paddingVertical: 8,
          borderRadius: 8,
          backgroundColor: pressed ? c.pressed : "transparent",
          opacity: option.disabled || option.muted ? 0.4 : 1,
        })}
      >
        {option.online !== undefined ? (
          <StatusDot tone={option.online ? "emerald" : "neutral"} />
        ) : (
          (option.leading ?? (option.icon ? <Icon name={option.icon} color={tone ?? c.icon} /> : null))
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={[styles.row, { gap: 6 }]}>
            <Text
              numberOfLines={option.wrapLabel ? undefined : 1}
              style={[
                styles.overlay,
                { color: tone ?? c.strong, flexShrink: 1 },
                option.fontFamily ? { fontFamily: option.fontFamily } : undefined,
              ]}
            >
              {option.label}
            </Text>
            {option.suffix && (
              <Text numberOfLines={1} style={[styles.overlayMeta, { color: c.muted, flexShrink: 1 }]}>
                · {option.suffix}
              </Text>
            )}
            {option.badge ? (
              <Text numberOfLines={1} style={[styles.caption, { color: tone ?? c.faint, flexShrink: 0 }]}>
                {option.badge}
              </Text>
            ) : null}
          </View>
          {option.description ? (
            <Text numberOfLines={2} style={[styles.overlayMeta, { color: c.muted }]}>
              {option.description}
            </Text>
          ) : null}
        </View>
        {checkable && <View style={{ width: 16 }}>{selected && <Icon name="check" color={c.accent} />}</View>}
      </Pressable>
      {option.accessory}
    </View>
  );
}

function SearchField({
  value,
  onChange,
  placeholder,
  action,
}: {
  action?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  const c = useColors();

  return (
    <View
      style={[
        styles.row,
        { marginHorizontal: 16, marginVertical: 8, paddingLeft: 12, borderRadius: 10, backgroundColor: c.inset },
      ]}
    >
      <Icon name="magnifying-glass" color={c.faint} />
      <TextInput
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.faint}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        // Fields people type in stay at 16 on phones (docs/ui-scale.md).
        style={[styles.body, { flex: 1, minHeight: 44, color: c.text }]}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChange("")}
          hitSlop={4}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="x-circle" color={c.faint} />
        </Pressable>
      ) : (
        !action && <View style={{ width: 12 }} />
      )}
      {action}
    </View>
  );
}

/** Form trigger of a picker: the label above, the current value in a field-sized row with a chevron. */
export function SelectField({
  label,
  value,
  leading,
  onPress,
  disabled,
  tone,
  hideLabel = false,
  expanded,
  compact = false,
}: {
  label: string;
  value: string;
  leading?: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  tone?: PickerOption<unknown>["tone"];
  hideLabel?: boolean;
  expanded?: boolean;
  compact?: boolean;
}) {
  const c = useColors();
  const settings = useSettingsDensity();
  const touchTarget = useMinimumTouchTarget();
  const type = useTypography();

  return (
    <View style={{ gap: 6 }}>
      {!hideLabel && (
        <Text
          style={[
            settings ? type.chrome : type.body,
            settings ? weightedFont(type.chrome.fontFamily, "medium") : { fontFamily: font.medium },
            { color: c.text },
          ]}
        >
          {label}
        </Text>
      )}
      <Skeleton>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${value}`}
          accessibilityState={{ disabled, expanded }}
          disabled={disabled}
          onPress={onPress}
          style={compact && { minWidth: 48, minHeight: Math.max(48, touchTarget), justifyContent: "center" }}
        >
          {({ pressed }) => (
            <View
              style={[
                styles.row,
                {
                  minHeight: compact ? 32 : touchTarget,
                  paddingVertical: compact ? 4 : 8,
                  paddingHorizontal: compact ? 8 : 12,
                  gap: compact ? 4 : 8,
                  borderRadius: compact ? 6 : 8,
                  borderWidth: 1,
                  borderColor: c.line,
                  backgroundColor: disabled ? c.sidebar : pressed ? c.inset : c.surface,
                },
              ]}
            >
              {leading}
              <Text
                numberOfLines={compact ? 2 : 1}
                style={[
                  compact ? type.small : type.body,
                  { flexGrow: 1, flexShrink: 1, color: disabled ? c.muted : (toneColor(c, tone) ?? c.text) },
                ]}
              >
                {value}
              </Text>
              <Icon name="chevron-up-down" size={compact ? 14 : 16} color={c.icon} />
            </View>
          )}
        </Pressable>
      </Skeleton>
    </View>
  );
}
