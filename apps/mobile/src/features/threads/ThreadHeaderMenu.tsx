import { Pressable, StyleSheet, View } from "react-native";
import { AnchoredOverlay } from "../../ui/AnchoredOverlay";
import { AnchoredMorphSurface } from "../../ui/AnchoredMorphSurface";
import { useAnchoredMenu } from "../../ui/useAnchoredMenu";
import { usePickerTrigger } from "../../ui/PickerPopover";
import { Icon } from "../../ui/Icon";
import { PickerRow, type PickerSection } from "../../ui/Picker";
import { useColors } from "../../ui/theme";

export function ThreadHeaderMenu<T extends string>({
  sections,
  onSelect,
}: {
  sections: PickerSection<T>[];
  onSelect: (value: T) => void;
}) {
  const c = useColors();
  const menu = useAnchoredMenu(false);
  const trigger = usePickerTrigger() ?? menu.trigger;

  return (
    <AnchoredOverlay
      visible={menu.present}
      onClose={menu.close}
      label="Thread actions"
      maxHeight={Infinity}
      triggerRef={menu.returnFocus ? trigger : undefined}
      renderSurface={(props) => (
        <AnchoredMorphSurface
          {...props}
          open={menu.open}
          progress={menu.progress}
          didPosition={menu.didPosition}
          width={244}
          triggerRadius={22}
          radius={20}
          coverAnchor
        />
      )}
      anchor={
        <Pressable
          ref={trigger}
          accessibilityRole="button"
          accessibilityLabel="Thread actions"
          accessibilityState={{ expanded: menu.open }}
          onPress={menu.show}
          style={({ pressed }) => [s.trigger, { backgroundColor: pressed ? c.pressed : "transparent" }]}
        >
          <Icon name="ellipsis-horizontal" size={20} />
        </Pressable>
      }
    >
      <View style={s.rows}>
        {sections
          .filter((section) => section.options.length)
          .map((section, index) => (
            <View key={section.options[0]?.value}>
              {index > 0 && <View style={[s.divider, { backgroundColor: c.rule }]} />}
              {section.options.map((option, row) => (
                <PickerRow
                  key={option.value}
                  option={{ ...option, wrapLabel: true }}
                  selected={false}
                  checkable={false}
                  buttonRef={index === 0 && row === 0 ? menu.firstRow : undefined}
                  onPress={() => {
                    if (!menu.close()) return;
                    menu.setReturnFocus(false);
                    onSelect(option.value);
                  }}
                />
              ))}
            </View>
          ))}
      </View>
    </AnchoredOverlay>
  );
}

const s = StyleSheet.create({
  trigger: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  rows: { padding: 6 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4, marginHorizontal: 8 },
});
