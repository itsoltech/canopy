import { useLayoutEffect, useRef, useState } from "react";
import { Alert, AppState } from "react-native";
import { IconButton, Button } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useVisibility } from "../../ui/viewport";
import { deviceChoices, useDevicePreferences } from "../settings/device-preferences";
import { VoiceConsentDialog } from "./VoiceConsentDialog";

const sections = [
  {
    options: deviceChoices.codexVoice.map((value) => ({
      value,
      label: value.charAt(0).toUpperCase() + value.slice(1),
    })),
  },
];

export function VoiceButton({
  selectable,
  retry = false,
  disabled,
  reason,
  start,
}: {
  selectable: boolean;
  retry?: boolean;
  disabled: boolean;
  reason?: string;
  start: (selectable: boolean) => void;
}) {
  const device = useDevicePreferences();
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const requested = useRef<ReturnType<typeof AppState.addEventListener> | undefined>(undefined);
  const visible = useVisibility();
  const blocked = disabled || !device.loaded || !visible;

  function canStart() {
    if (blocked || AppState.currentState !== "active") return false;

    if (!reason) return true;

    Alert.alert("Voice mode unavailable", reason);

    return false;
  }

  function begin() {
    if (!canStart()) return;

    if (device.voiceConsent.granted) start(selectable);
    else setAsking(true);
  }

  useLayoutEffect(
    () => () => {
      requested.current?.remove();
      requested.current = undefined;
    },
    [visible, selectable],
  );

  return (
    <>
      {retry ? (
        <Button
          size="sm"
          title="Retry call"
          style={{ borderRadius: 20 }}
          disabled={blocked}
          onPress={begin}
          reserveTouchTarget
        />
      ) : (
        <IconButton
          ref={anchor}
          icon="microphone"
          iconSize={19}
          size="sm"
          style={{ width: 36, height: 36, borderRadius: 18 }}
          label={reason ? "Show why voice mode is unavailable" : selectable ? "Choose voice" : "Start voice mode"}
          disabled={blocked}
          onPress={() => (selectable && !reason ? setOpen(true) : begin())}
        />
      )}
      {asking && (
        <VoiceConsentDialog
          onDismiss={(agreed) => {
            setAsking(false);

            if (agreed && device.voiceConsent.granted && canStart()) start(selectable);
          }}
        />
      )}
      {selectable && !retry && (
        <PickerSheet
          anchor={anchor}
          visible={open && visible}
          title="Choose voice"
          value={device.values.codexVoice}
          sections={sections}
          closeOnSelect={false}
          onSelect={(value) => device.set("codexVoice", value)}
          onClose={() => setOpen(false)}
          onDismiss={() => {
            if (!requested.current) return;
            requested.current.remove();
            requested.current = undefined;

            begin();
          }}
          footer={
            <Button
              title="Start voice mode"
              icon="microphone"
              variant="primary"
              disabled={blocked}
              onPress={() => {
                // Leaving the app during the dismiss transition must not arm a call on return.
                requested.current?.remove();
                requested.current = AppState.addEventListener("change", (state) => {
                  if (state === "active") return;
                  requested.current?.remove();
                  requested.current = undefined;
                });
                setOpen(false);
              }}
            />
          }
        />
      )}
    </>
  );
}
