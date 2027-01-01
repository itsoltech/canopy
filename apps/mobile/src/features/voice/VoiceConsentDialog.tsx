import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { AppState, ScrollView, Text, View } from "react-native";
import { Button } from "../../ui/components";
import { Overlay } from "../../ui/Overlay";
import { SheetDragArea } from "../../ui/SheetDragArea";
import { font, useColors, useTypography } from "../../ui/theme";
import { useDevicePreferences } from "../settings/device-preferences";

const title = "Voice conversations with Codex";

export function VoiceConsentDialog({ onDismiss }: { onDismiss: (agreed: boolean) => void }) {
  const { voiceConsent } = useDevicePreferences();
  const c = useColors();
  const type = useTypography();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(true);
  const accepted = useRef(false);
  const cancelled = useRef(false);

  const cancel = useCallback(() => {
    cancelled.current = true;
    setOpen(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      const listener = AppState.addEventListener("change", (state) => {
        if (state !== "active") cancel();
      });

      return () => {
        listener.remove();
        cancel();
      };
    }, [cancel]),
  );

  async function agree() {
    if (saving || cancelled.current || AppState.currentState !== "active") return;
    setSaving(true);
    setFailed(false);

    try {
      await voiceConsent.change(true);
      accepted.current = true;
      setOpen(false);
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Overlay
      visible={open}
      label={title}
      onClose={cancel}
      onDismiss={() => onDismiss(accepted.current && !cancelled.current)}
    >
      <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, gap: 16, flexShrink: 1 }}>
        <SheetDragArea>
          <Text
            accessibilityRole="header"
            style={[type.body, { fontSize: 18, lineHeight: 28, fontFamily: font.semibold, color: c.text }]}
          >
            {title}
          </Text>
        </SheetDragArea>
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 12 }}>
          <Text style={[type.body, { color: c.body }]}>
            Canopy sends audio from your microphone to your configured Codex voice service so you can talk to your agent
            in real time.
          </Text>
          <Text style={[type.body, { color: c.body }]}>
            Canopy saves a transcript in your chat history. It doesn’t store audio recordings.
          </Text>
          {failed && (
            <Text accessibilityRole="alert" style={[type.small, { color: c.danger }]}>
              Couldn’t save your choice. Check your device storage and try again.
            </Text>
          )}
        </ScrollView>
        <View style={{ gap: 8 }}>
          <Button title="Agree and continue" variant="primary" busy={saving} onPress={() => void agree()} />
          <Button title="Cancel" onPress={cancel} />
        </View>
      </View>
    </Overlay>
  );
}
