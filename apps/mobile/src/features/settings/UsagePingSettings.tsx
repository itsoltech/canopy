import { useState } from "react";
import { useUsagePing } from "../../state/usage-ping";
import { Button, Notice } from "../../ui/components";
import { SettingToggle, SettingsGroup, SettingsRow } from "./SettingsGroup";
import { useDevicePreferences } from "./device-preferences";

export function UsagePingSettings({ disabled = false, paired = false }: { disabled?: boolean; paired?: boolean }) {
  const { enabled, saving, error, change } = useUsagePing();

  return (
    <SettingsGroup title="Privacy" description="This device">
      <SettingToggle
        title="Send daily usage ping"
        description="Canopy sends its version, operating system, CPU architecture, language and screen size to its analytics server to estimate daily use."
        value={enabled ?? false}
        disabled={disabled || saving || enabled === undefined}
        onChange={(value) => void change(value)}
      />
      {error ? <Notice error>{error}</Notice> : null}
      {paired && <VoicePrivacy />}
    </SettingsGroup>
  );
}

function VoicePrivacy() {
  const { voiceConsent } = useDevicePreferences();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function withdraw() {
    setSaving(true);
    setFailed(false);

    try {
      await voiceConsent.change(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsRow
      title="Codex voice conversations"
      description={
        voiceConsent.granted
          ? "You agreed to share microphone audio with your Codex voice service during calls. Withdraw consent to have Canopy ask again."
          : "Canopy will ask before sharing microphone audio with your Codex voice service."
      }
      control={
        voiceConsent.granted && <Button title="Withdraw consent" busy={saving} onPress={() => void withdraw()} />
      }
    >
      {failed && <Notice error>Couldn’t withdraw consent. Check your device storage and try again.</Notice>}
    </SettingsRow>
  );
}
