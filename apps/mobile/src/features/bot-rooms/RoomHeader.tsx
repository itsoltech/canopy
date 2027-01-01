import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { memberLabel } from "@canopy/client-state/room-members";
import { useSession } from "../../state/session";
import { Sheet } from "../../ui/components";
import { Text } from "react-native";
import { useColors, useTypography } from "../../ui/theme";
import { PickerSheet } from "../../ui/Picker";
import { PickerPopover, usePickerAnchor } from "../../ui/PickerPopover";
import { ChatIdentityHeader } from "../navigation/ChatIdentityHeader";
import { RoomHeaderAvatars } from "./RoomHeaderAvatars";
import { useFinishAccess } from "./finish-read";
import { useRoomCapabilities } from "./room-lists";
import { RoomEditor } from "./RoomEditor";
import { RoomFinishPolicy } from "./RoomFinishPolicy";
import type { RoomControl } from "./useRoomControl";

export function RoomHeader({
  room,
  loading,
  busy,
  onControl,
  onSaved,
  onJump,
}: {
  room: ui.BotRoom | undefined;
  loading: boolean;
  busy: boolean;
  onControl: (input: RoomControl) => void;
  onSaved: () => void;
  onJump: (id: string) => void;
}) {
  const { online } = useSession();
  const { independent } = useRoomCapabilities();
  const colors = useColors();
  const type = useTypography();
  const [panel, setPanel] = useState("");
  const anchor = usePickerAnchor();
  const policy = useFinishAccess().read;
  const members = room ? ["You", ...room.members.map((member) => memberLabel(member, room.members))].join(", ") : "";
  const close = () => setPanel("");

  return (
    <>
      <ChatIdentityHeader
        ref={anchor}
        name={room?.name ?? "Group"}
        label={room ? `View group details for ${room.name}` : "Group"}
        loading={!room && loading}
        subtitle={room?.archived ? "Archived" : undefined}
        onPress={() => setPanel("menu")}
        renderAvatar={room && ((size) => <RoomHeaderAvatars room={room} size={size} online={online} />)}
      />
      {room && (
        <>
          {room.archived ? (
            <PickerPopover anchor={anchor} title={room.name} visible={panel === "menu"} onClose={close}>
              <Text style={[type.body, { color: colors.text, padding: 8 }]}>{members}</Text>
            </PickerPopover>
          ) : (
            <PickerSheet
              anchor={anchor}
              title={room.name}
              visible={panel === "menu"}
              onClose={close}
              sections={[
                {
                  title: members,
                  wrapTitle: true,
                  options: [
                    ...(independent ? [{ value: "edit", label: "Edit group" }] : []),
                    ...(independent && policy ? [{ value: "policy", label: "Change finish check" }] : []),
                    { value: "reset", label: "Reset group", tone: "danger" as const },
                    { value: "archive", label: "Archive group", tone: "danger" as const },
                  ].map((option) => ({ ...option, disabled: !online || busy })),
                },
              ]}
              onSelect={(action) => {
                if (action === "edit" || action === "policy") setPanel(action);
                else onControl({ action });
              }}
            />
          )}
          {panel === "edit" && !room.archived && (
            <RoomEditor
              room={room}
              onClose={close}
              onSaved={() => {
                close();
                onSaved();
              }}
            />
          )}
          {panel === "policy" && !room.archived && (
            <Sheet title="Group finish check" visible onClose={close}>
              <RoomFinishPolicy
                kind="room"
                id={room.id}
                onJump={(id) => {
                  close();
                  onJump(id);
                }}
              />
            </Sheet>
          )}
        </>
      )}
    </>
  );
}
