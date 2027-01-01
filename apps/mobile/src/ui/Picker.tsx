import { PickerPopover, usePickerTrigger, type PickerAnchor } from "./PickerPopover";
import { useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SearchField } from "./SearchField";
import type { IconName } from "@canopy/ui/icons";
import { Icon } from "./Icon";
import { Overlay } from "./Overlay";
import { SheetDragArea } from "./SheetDragArea";
import { font, styles, useColors, useTypography, weightedFont, type Colors } from "./theme";
import { Skeleton } from "./Skeleton";
import { StatusDot } from "./Badge";
import { useMinimumTouchTarget, useSettingsDensity } from "./density";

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
  /** Reserve space for live status text that can wrap while this menu is open. */
  descriptionMinHeight?: number;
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
  anchor?: PickerAnchor;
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
  query?: string;
  /** Observe search text when the caller needs to expand the search scope. */
  onQueryChange?: (query: string) => void;
  closeOnSelect?: boolean;
}

/** Single-choice and action menus close on selection. Checklists stay open. */
export function PickerSheet<T>(props: PickerSheetProps<T>) {
  const anchor = usePickerTrigger(props.anchor);

  const {
    title,
    visible,
    onClose,
    onDismiss,
    search,
    searchAction,
    header,
    belowSearch,
    footer,
    query: controlledQuery,
    onQueryChange,
  } = props;

  const c = useColors();
  const [localQuery, setQuery] = useState("");
  const query = controlledQuery ?? localQuery;

  function changeQuery(next: string) {
    if (controlledQuery === undefined) setQuery(next);
    onQueryChange?.(next);
  }

  function close() {
    changeQuery("");
    onClose();
  }

  const searchField = search && (
    <SearchField
      value={query}
      onChange={changeQuery}
      label={search}
      action={searchAction}
      bare
      style={{ marginHorizontal: 12, marginVertical: 8, paddingLeft: 10, minHeight: 44, backgroundColor: c.inset }}
    />
  );

  const rows = <PickerRows {...props} query={query} onClose={close} />;

  const searchInTitle = belowSearch && !header;

  if (anchor)
    return (
      <PickerPopover
        anchor={anchor}
        title={title}
        visible={visible}
        onClose={close}
        onDismiss={onDismiss}
        titleField={searchInTitle && searchField}
        width={search || footer || header ? 376 : 312}
        footer={footer}
      >
        <View style={{ marginHorizontal: -8 }}>
          {header}
          {!searchInTitle && searchField}
          {belowSearch}
        </View>
        {rows}
      </PickerPopover>
    );

  return (
    <Overlay visible={visible} onClose={close} onDismiss={onDismiss} label={title}>
      <SheetDragArea style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
        <Text accessibilityRole="header" style={[styles.overlayHeading, { color: c.muted }]}>
          {title}
        </Text>
      </SheetDragArea>
      {header}
      {searchField}
      {belowSearch}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 4 }}
        style={{ flexGrow: 0 }}
      >
        {rows}
      </ScrollView>
      {footer}
    </Overlay>
  );
}

function PickerRows<T>({
  sections,
  value,
  selected,
  query,
  onSelect,
  onClose: close,
  closeOnSelect = true,
  note,
}: PickerSheetProps<T> & { query: string }) {
  const c = useColors();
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

  return (
    <>
      {shown.map((section, index) => (
        <View key={section.id ?? section.title ?? index} accessibilityRole="list">
          {index > 0 && section.separator && (
            <View style={{ height: 1, marginVertical: 4, marginHorizontal: 8, backgroundColor: c.rule }} />
          )}
          {section.title ? (
            <Text
              accessibilityRole="header"
              numberOfLines={section.wrapTitle ? undefined : 1}
              style={[styles.overlayHeading, { color: c.muted, paddingHorizontal: 8, paddingTop: 6, paddingBottom: 2 }]}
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
    </>
  );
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
          paddingVertical: option.descriptionMinHeight ? 4 : 8,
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
            <Text
              numberOfLines={2}
              style={[styles.overlayMeta, { color: c.muted, minHeight: option.descriptionMinHeight }]}
            >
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

/** Form trigger of a picker: the label above, the current value in a field-sized row with a chevron. */
export function SelectField({
  ref,
  label,
  value,
  leading,
  onPress,
  disabled,
  tone,
  hideLabel = false,
  inline = false,
  expanded,
  compact = false,
}: {
  ref?: PickerAnchor;
  label: string;
  value: string;
  leading?: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  tone?: PickerOption<unknown>["tone"];
  hideLabel?: boolean;
  inline?: boolean;
  expanded?: boolean;
  compact?: boolean;
}) {
  const c = useColors();
  const settings = useSettingsDensity();
  const touchTarget = useMinimumTouchTarget();
  const type = useTypography();

  return (
    <View style={{ gap: 6 }}>
      {!hideLabel && !inline && (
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
          ref={ref}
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
                inline && {
                  minHeight: 48,
                  paddingHorizontal: 0,
                  borderWidth: 0,
                  borderRadius: 0,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  backgroundColor: pressed ? c.pressed : "transparent",
                },
              ]}
            >
              {inline && <Text style={[type.small, { color: c.muted, maxWidth: "38%" }]}>{label}</Text>}
              {inline && <View style={styles.fill} />}
              {leading}
              <Text
                numberOfLines={compact || inline ? 2 : 1}
                style={[
                  compact || inline ? type.small : type.body,
                  {
                    flexGrow: inline ? 0 : 1,
                    flexShrink: 1,
                    color: disabled ? c.muted : (toneColor(c, tone) ?? c.text),
                  },
                  inline && { textAlign: "right" },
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
