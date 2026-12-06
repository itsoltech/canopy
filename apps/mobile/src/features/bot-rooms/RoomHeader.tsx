import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { memberLabel } from "@canopy/client-state/room-members";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { Sheet } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { ChatIdentityHeader } from "../navigation/ChatIdentityHeader";
import { RoomHeaderAvatars } from "./RoomHeaderAvatars";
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
  const { projects } = useOverview();
  const [panel, setPanel] = useState("");
  const policy = useFinishAccess().read;
  const project = projects.find((item) => item.id === room?.projectId);
  const members = room ? ["You", ...room.members.map((member) => memberLabel(member, room.members))].join(", ") : "";
  const close = () => setPanel("");

  return (
    <>
      <ChatIdentityHeader
        name={room?.name ?? "Room"}
        label={room ? `View room details for ${room.name}` : "Room"}
        loading={!room && loading}
        subtitle={[room?.archived && "Archived", project?.name].filter(Boolean).join(" · ")}
        onPress={() => setPanel("menu")}
        renderAvatar={room && ((size) => <RoomHeaderAvatars room={room} size={size} online={online} />)}
      />
      {room && (
        <>
          <PickerSheet
            title={room.name}
            visible={panel === "menu"}
            onClose={close}
            sections={[
              {
                title: members,
                wrapTitle: true,
                options: [
                  { value: "project", label: "View project rooms", suffix: project?.name ?? "" },
                  ...(!room.archived
                    ? [
                        ...(threadsEnabled && !project?.archivedAt ? [{ value: "edit", label: "Edit room" }] : []),
                        ...(policy ? [{ value: "policy", label: "Change finish check" }] : []),
                        { value: "reset", label: "Reset room", tone: "danger" as const },
                        { value: "archive", label: "Archive room", tone: "danger" as const },
                      ]
                    : []),
                ].map((option) => ({ ...option, disabled: !online || busy })),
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
