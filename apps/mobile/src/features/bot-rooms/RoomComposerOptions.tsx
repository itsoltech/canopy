import type { ui } from "@canopy/contracts";
import { plural } from "@canopy/domain/humanize";
import { MAX_ROOM_FOLLOWUPS, roomNeedsLead } from "@canopy/client-state/room-composer";
import { memberLabel } from "@canopy/client-state/room-members";
import { Text, View } from "react-native";
import type { PickerOption } from "../../ui/Picker";
import { Field, Notice } from "../../ui/components";
import { Checkbox } from "../../ui/Checkbox";
import { styles, useColors } from "../../ui/theme";
import { SettingChoice } from "../settings/SettingsGroup";
import type { RoomMessageOptions, RoomMode } from "./room-message";

const modes: { value: RoomMode; label: string; description: string }[] = [
  {
    value: "opinions",
    label: "Group message",
    description: "Bots reply and can follow up with each other. Mention specific bots to start with them.",
  },
  { value: "synthesis", label: "Opinions and synthesis", description: "A lead summarizes the selected bots’ replies." },
  { value: "consultation", label: "Shared task", description: "A lead can consult up to two other bots." },
  { value: "note", label: "Note", description: "Post to the group without asking for a reply." },
];

export function RoomComposerOptions({
  room,
  options,
  recipients,
  workspaces,
  disabled,
  change,
}: {
  room: ui.BotRoom;
  options: RoomMessageOptions;
  recipients: string[];
  workspaces: PickerOption<string>[];
  disabled: boolean;
  change: (patch: Partial<RoomMessageOptions>) => void;
}) {
  const c = useColors();
  const consultation = options.mode === "consultation";
  const showFollowUps = options.mode === "opinions" && room.members.length > 1;
  const parsedFollowUps = /^\d+$/.test(options.followUpTurns) ? Number(options.followUpTurns) : 0;
  const extraFollowUps = showFollowUps ? Math.max(0, Math.min(MAX_ROOM_FOLLOWUPS, parsedFollowUps)) : 0;

  const turns = consultation
    ? recipients.length
      ? 2 + Math.min(2, recipients.length)
      : 1
    : recipients.length + Number(options.mode === "synthesis") + extraFollowUps;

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
          {showFollowUps && (
            <>
              <Field
                label="Bot follow-up turns"
                inputMode="numeric"
                value={options.followUpTurns}
                editable={!disabled}
                onChangeText={(followUpTurns) => change({ followUpTurns })}
              />
              <Notice>Extra turns bots can use to reply to each other. Set to 0 for one reply per bot.</Notice>
            </>
          )}
          <Field
            label="Collection time (minutes)"
            inputMode="numeric"
            value={options.minutes}
            editable={!disabled}
            onChangeText={(minutes) => change({ minutes })}
          />
          {(!!options.workspace || workspaces.length > 0) && (
            <SettingChoice
              disabled={disabled}
              title="Allow work in a project thread"
              description="Bots with access to this project can start a read-only thread. Everyone in the group can read its status."
              value={options.workspace}
              options={[
                { value: "", label: "No workspace access" },
                ...workspaces,
                ...(options.workspace && !workspaces.some((w) => w.value === options.workspace)
                  ? [{ value: options.workspace, label: "Unavailable workspace", disabled: true }]
                  : []),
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
