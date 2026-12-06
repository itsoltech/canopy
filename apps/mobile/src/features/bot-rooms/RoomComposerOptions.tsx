import type { ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { plural } from "@canopy/domain/humanize";
import { roomNeedsLead } from "@canopy/client-state/room-composer";
import { memberLabel } from "@canopy/client-state/room-members";
import { Text, View } from "react-native";
import { useOverview } from "../../state/overview";
import { Field, Notice } from "../../ui/components";
import { Checkbox } from "../../ui/Checkbox";
import { styles, useColors } from "../../ui/theme";
import { SettingChoice } from "../settings/SettingsGroup";
import type { RoomMessageOptions, RoomMode } from "./room-message";

const modes: { value: RoomMode; label: string; description: string }[] = [
  { value: "opinions", label: "Group message", description: "Everyone replies unless you mention specific bots." },
  { value: "synthesis", label: "Opinions and synthesis", description: "A lead summarizes the selected bots’ replies." },
  { value: "consultation", label: "Shared task", description: "A lead can consult up to two other bots." },
  { value: "note", label: "Note", description: "Post to the room without asking for a reply." },
];

export function RoomComposerOptions({
  room,
  options,
  recipients,
  disabled,
  change,
}: {
  room: ui.BotRoom;
  options: RoomMessageOptions;
  recipients: string[];
  disabled: boolean;
  change: (patch: Partial<RoomMessageOptions>) => void;
}) {
  const { projects } = useOverview();
  const c = useColors();
  const workspaces = projects.find((p) => p.id === room.projectId)?.workspaces.filter((w) => !splitId(w.id).node) ?? [];
  const consultation = options.mode === "consultation";

  const turns = consultation
    ? recipients.length
      ? 2 + Math.min(2, recipients.length)
      : 1
    : recipients.length + Number(options.mode === "synthesis");

  return (
    <View style={{ gap: 8 }}>
      <SettingChoice
        disabled={disabled}
        title="Response format"
        value={options.mode}
        options={modes}
        onChange={(mode) => change({ mode })}
      />
      {roomNeedsLead(options.mode) && (
        <>
          <SettingChoice
            disabled={disabled}
            title="Lead"
            value={options.lead}
            options={[
              { value: "", label: "Choose a lead" },
              ...room.members.map((m) => ({ value: m.botId, label: memberLabel(m, room.members) })),
            ]}
            onChange={(lead) => change({ lead })}
          />
          <Text style={[styles.label, { color: c.text }]}>
            {consultation ? "Allow consultations with" : "Ask for a reply (up to 4)"}
          </Text>
          {room.members
            .filter((m) => !consultation || m.botId !== options.lead)
            .map((m) => {
              const checked = recipients.includes(m.botId);

              return (
                <Checkbox
                  key={m.botId}
                  label={memberLabel(m, room.members)}
                  checked={checked}
                  disabled={disabled || (!checked && recipients.length >= 4)}
                  onChange={(yes) =>
                    change({ selected: yes ? [...recipients, m.botId] : recipients.filter((id) => id !== m.botId) })
                  }
                />
              );
            })}
        </>
      )}
      {options.mode !== "note" && (
        <>
          <Field
            label="Collection time (minutes)"
            inputMode="numeric"
            value={options.minutes}
            editable={!disabled}
            onChangeText={(minutes) => change({ minutes })}
          />
          {workspaces.length > 0 && (
            <SettingChoice
              disabled={disabled}
              title="Allow work in a project thread"
              description="A bot can start a read-only thread here. Everyone in the room gets its status report."
              value={options.workspace}
              options={[
                { value: "", label: "No workspace access" },
                ...workspaces.map((w) => ({ value: w.id, label: w.label || w.rootPath })),
              ]}
              onChange={(workspace) => change({ workspace })}
            />
          )}
          {turns > 0 && <Notice>Up to {plural(turns, "work turn")}.</Notice>}
        </>
      )}
    </View>
  );
}
