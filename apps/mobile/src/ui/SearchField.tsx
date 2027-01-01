import { useState, type Ref, type ReactNode } from "react";
import { Pressable, View, type TextInputInstance, type StyleProp, type ViewStyle } from "react-native";
import { TextInput } from "./TextInput";
import { Icon } from "./Icon";
import { styles, useColors } from "./theme";

/**
 * Web: SearchField. A ringed 40 dp field with a leading magnifier; the ring turns brand and 2 dp on focus. Text stays
 * 16 on phones (no zoom on focus). A clear button appears inside, at the end, so the text does not move.
 */
export function SearchField({
  action,
  label,
  placeholder = label,
  value,
  onChange,
  onSubmit,
  bare = false,
  compact = false,
  ref,
  autoFocus = false,
  mutedColor,
  style,
}: {
  action?: ReactNode;
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (text: string) => void;
  /** Without the ring and fill (the sidebar's search); focus still shows the brand ring. */
  bare?: boolean;
  compact?: boolean;
  ref?: Ref<TextInputInstance>;
  autoFocus?: boolean;
  mutedColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const [focused, setFocused] = useState(false);
  const leftPadding = bare ? 4 : 10;

  return (
    <View
      style={[
        styles.row,
        {
          minHeight: 40,
          paddingLeft: leftPadding,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: bare ? "transparent" : c.ring,
          backgroundColor: bare ? "transparent" : c.surface,
        },
        bare && { gap: 4 },
        focused && { borderWidth: 2, borderColor: c.brand, paddingLeft: leftPadding - 1 },
        style,
      ]}
    >
      <Icon name="magnifying-glass" color={mutedColor ?? c.faint} />
      <TextInput
        ref={ref}
        autoFocus={autoFocus}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={mutedColor ?? c.muted}
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        onSubmitEditing={onSubmit && ((event) => onSubmit(event.nativeEvent.text))}
        style={[compact ? styles.meta : styles.body, { flex: 1, minWidth: 0, color: c.text, paddingVertical: 8 }]}
      />
      {(!bare || value.length > 0) && (
        <View style={{ width: bare ? 32 : 36, alignItems: "center" }}>
          {value ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              onPress={() => onChange("")}
              hitSlop={6}
              style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="x-circle" color={mutedColor ?? c.faint} />
            </Pressable>
          ) : null}
        </View>
      )}
      {action}
    </View>
  );
}
