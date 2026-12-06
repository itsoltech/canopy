import { useState } from "react";
import { useLayout } from "../../state/layout";
import { plural } from "@canopy/domain/humanize";
import { Button, Notice } from "../../ui/components";
import { SettingsGroup, SettingsRow } from "../settings/SettingsGroup";
import { useRoomCapabilities, useRoomList } from "./room-lists";
import { RoomEditor } from "./RoomEditor";

export function ProjectRooms({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const layout = useLayout();
  const result = useRoomList(projectId);
  const { create } = useRoomCapabilities();
  const [creating, setCreating] = useState(false);

  function onOpenRoom(id: string) {
    onClose();
    layout.open({ pathname: "/bot-room/[id]", params: { id } });
  }

  return (
    <>
      <SettingsGroup
        title="Rooms"
        actions={create && <Button title="Create room" icon="plus" onPress={() => setCreating(true)} />}
      >
        {!!result.error && (
          <>
            <Notice error>Could not load rooms. Check the connection and retry.</Notice>
            <Button title="Retry" onPress={() => void result.reload().catch(() => undefined)} />
          </>
        )}
        {result.rooms?.map((room) => (
          <SettingsRow
            key={room.id}
            title={room.name}
            description={room.archived ? "Archived" : plural(room.members.length, "member")}
            onPress={() => onOpenRoom(room.id)}
          />
        ))}
        {!result.error && !result.rooms?.length && (
          <SettingsRow
            title={result.loaded ? "No rooms yet" : result.pending ? "Loading rooms…" : "Reconnect to load rooms."}
          />
        )}
      </SettingsGroup>
      {creating && create && (
        <RoomEditor
          projectId={projectId}
          onClose={() => setCreating(false)}
          onSaved={(room) => {
            setCreating(false);
            onOpenRoom(room.id);
          }}
        />
      )}
    </>
  );
}
