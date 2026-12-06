import { useState } from "react";
import { Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { memberLabel } from "@canopy/client-state/room-members";
import { useAppearance } from "../../state/appearance";
import { useLayout } from "../../state/layout";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { IconButton, ScreenHeader, Sheet } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { useColors, useTypography } from "../../ui/theme";
import { SidebarToggle } from "../navigation/SidebarToggle";
import { useFinishAccess } from "./finish-read";
import { ProjectRooms } from "./ProjectRooms";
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
  const { threadsEnabled } = useAppearance();
  const { wide } = useLayout();
  const { projects } = useOverview();
  const c = useColors();
  const type = useTypography();
  const [panel, setPanel] = useState("");
  const policy = useFinishAccess().read;
  const project = projects.find((item) => item.id === room?.projectId);
  const members = room ? ["You", ...room.members.map((member) => memberLabel(member, room.members))].join(", ") : "";
  const close = () => setPanel("");

  return (
    <>
      <ScreenHeader
        title={room?.name ?? "Room"}
        loading={!room && loading}
        subtitle={project?.name}
        left={wide ? <SidebarToggle /> : undefined}
        right={
          room && (
            <IconButton
              label="Room settings"
              icon="ellipsis-horizontal"
              disabled={!online || busy}
              onPress={() => setPanel("menu")}
            />
          )
        }
      />
      {room && (
        <View style={{ paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: 1, borderColor: c.line }}>
          <Text numberOfLines={2} style={[type.small, { color: c.muted }]}>
            {room.archived ? "Archived · " : ""}
            {members}
          </Text>
        </View>
      )}
      {room && (
        <>
          <PickerSheet
            title="Room settings"
            visible={panel === "menu"}
            onClose={close}
            sections={[
              {
                options: [
                  { value: "project", label: "View project rooms" },
                  ...(!room.archived
                    ? [
                        ...(threadsEnabled && !project?.archivedAt ? [{ value: "edit", label: "Edit room" }] : []),
                        ...(policy ? [{ value: "policy", label: "Change finish check" }] : []),
                        { value: "reset", label: "Reset room", tone: "danger" as const },
                        { value: "archive", label: "Archive room", tone: "danger" as const },
                      ]
                    : []),
                ],
              },
            ]}
            onSelect={(action) => {
              if (action === "edit" || action === "policy" || action === "project") setPanel(action);
              else onControl({ action });
            }}
          />
          {panel === "project" && (
            <Sheet title={project?.name ?? "Project rooms"} visible onClose={close}>
              <ProjectRooms projectId={room.projectId} onClose={close} />
            </Sheet>
          )}
          {panel === "edit" && !room.archived && (
            <RoomEditor
              room={room}
              projectId={room.projectId}
              onClose={close}
              onSaved={() => {
                close();
                onSaved();
              }}
            />
          )}
          {panel === "policy" && !room.archived && (
            <Sheet title="Room finish check" visible onClose={close}>
              <RoomFinishPolicy
                kind="room"
                id={room.id}
                projectId={room.projectId}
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
