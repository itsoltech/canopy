import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject, type ComponentRef } from "react";
import { AccessibilityInfo, Pressable, Text, View } from "react-native";
import { cancelAnimation, Easing, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { compactEffortName, compactModelName } from "@canopy/domain/model-name";
import { AnchoredOverlay } from "../../ui/AnchoredOverlay";
import { IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { motion, smoothOut, useReducedMotion } from "../../ui/motion";
import { styles, useColors } from "../../ui/theme";
import { useEffortLabel } from "../settings/display";
import { ComposerPill } from "../threads/ComposerBox";
import { effortLabel, providerName, type ModelChoice } from "./catalog";
import { EffortMorphSurface } from "./EffortMorphSurface";
import { EffortSlider } from "./EffortSlider";

// The shared web popover's --ease-spring.
const openEase = Easing.bezierFn(0.34, 1.25, 0.64, 1);

interface PickerProps {
  choice: ModelChoice;
  value: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onModel: () => void;
  onSelect: (effort: string) => void;
  defaultEffort?: string;
  hasOverride?: boolean;
}

export function ComposerEffortPicker({
  choice,
  value,
  open,
  onOpenChange,
  onModel,
  onSelect,
  defaultEffort: fallback = choice.defaultEffort,
  hasOverride,
}: PickerProps) {
  const label = useEffortLabel();
  const title = compactEffortName(label(value));
  const defaultEffort = choice.efforts.includes(fallback) ? fallback : "";
  // Keep the toolbar and the return destination still while dragging.
  const [frozenTitle, freeze] = useState<string>();
  const [positioned, setPositioned] = useState(false);
  const progress = useSharedValue(0);
  const reduced = useReducedMotion();
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const slider = useRef<ComponentRef<typeof View>>(null);
  const currentOpen = useRef(open);
  const [returnFocus, setReturnFocus] = useState(true);
  useLayoutEffect(() => {
    currentOpen.current = open;
  }, [open]);

  if (open && frozenTitle === undefined) {
    freeze(title);
    setReturnFocus(true);
  }

  const didPosition = useCallback(() => setPositioned(true), []);

  const focusSlider = useCallback(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (enabled && currentOpen.current && slider.current)
        AccessibilityInfo.sendAccessibilityEvent(slider.current, "focus");
    });
  }, []);

  const finish = useCallback(
    (opened: boolean) => {
      if (opened !== currentOpen.current) return;

      if (opened) focusSlider();
      else {
        freeze(undefined);
        setPositioned(false);
      }
    },
    [focusSlider],
  );

  const present = frozenTitle !== undefined || open;
  useEffect(() => {
    if (!present || (open && !positioned)) return;
    progress.set(
      withTiming(
        open ? 1 : 0,
        {
          duration: reduced ? 0 : open ? motion.fast : motion.quick,
          easing: open ? openEase : smoothOut,
        },
        (done) => {
          if (done) scheduleOnRN(finish, open);
        },
      ),
    );

    return () => cancelAnimation(progress);
  }, [open, present, positioned, reduced, progress, finish]);

  const close = () => {
    if (currentOpen.current) onOpenChange(false);
  };

  return (
    <AnchoredOverlay
      label="Reasoning effort"
      visible={present}
      onClose={close}
      triggerRef={returnFocus ? trigger : undefined}
      anchor={
        <ComposerPill
          toolbar
          icon="light-bulb"
          title={frozenTitle ?? title}
          triggerRef={trigger}
          expanded={open}
          accessibilityLabel={`Reasoning effort: ${effortLabel(value)}${defaultEffort && value === defaultEffort ? " (default)" : ""}`}
          onPress={() => onOpenChange(!open)}
        />
      }
      renderSurface={(props) => (
        <EffortMorphSurface
          key={props.content.id}
          {...props}
          open={open}
          progress={progress}
          didPosition={didPosition}
        />
      )}
    >
      <EffortPanel
        key={choice.key}
        {...{ choice, value, defaultEffort, onSelect, slider, close }}
        canReset={Boolean(hasOverride) || value !== defaultEffort}
        onReset={() => {
          onSelect("");
          focusSlider();
        }}
        onModel={() => {
          // The model sheet may dismiss the keyboard before its first commit.
          currentOpen.current = false;
          setReturnFocus(false);
          onModel();
        }}
      />
    </AnchoredOverlay>
  );
}

function EffortPanel({
  choice,
  value,
  defaultEffort,
  canReset,
  onSelect,
  slider,
  onModel,
  onReset,
  close,
}: Pick<PickerProps, "choice" | "value" | "defaultEffort" | "onSelect" | "onModel"> & {
  canReset: boolean;
  slider: RefObject<ComponentRef<typeof View> | null>;
  onReset: () => void;
  close: () => void;
}) {
  const c = useColors();
  const [preview, onPreview] = useState<string>();
  const shown = preview ?? value;
  const isDefault = defaultEffort && shown === defaultEffort;

  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
      <View style={[styles.row, { gap: 4 }]}>
        <IconButton icon="x-mark" size="sm" label="Close reasoning effort" onPress={close} />
        <Text accessibilityRole="header" style={[styles.heading, { color: c.accent, textAlign: "center", flex: 1 }]}>
          {effortLabel(shown)}
          {isDefault ? <Text style={[styles.overlayMeta, { color: c.muted }]}>{"  Default"}</Text> : null}
        </Text>
        <IconButton
          icon="arrow-path"
          size="sm"
          label={defaultEffort ? `Reset to the default (${effortLabel(defaultEffort)})` : "Reset to the default"}
          disabled={!canReset}
          onPress={onReset}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Choose model, ${choice.name}`}
        onPress={onModel}
        style={({ pressed }) => [
          styles.row,
          {
            alignSelf: "center",
            justifyContent: "center",
            gap: 2,
            paddingHorizontal: 6,
            minHeight: 40,
            maxWidth: "100%",
            borderRadius: 8,
            backgroundColor: pressed ? c.pressed : "transparent",
          },
        ]}
      >
        <Text numberOfLines={2} style={[styles.overlay, { flexShrink: 1, textAlign: "center", color: c.muted }]}>
          {compactModelName(choice.name)}
        </Text>
        <Icon name="chevron-right" size={14} color={c.faint} />
      </Pressable>
      <EffortSlider
        steps={choice.efforts}
        value={value}
        preview={preview}
        onPreview={onPreview}
        onSelect={onSelect}
        sliderRef={slider}
      />
      {!defaultEffort && (
        <Text style={[styles.overlayMeta, { color: c.muted, textAlign: "center", paddingBottom: 4 }]}>
          {providerName(choice.provider)} chooses the default effort.
        </Text>
      )}
    </View>
  );
}
