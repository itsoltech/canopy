import { useCallback, useState } from "react";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Notice } from "../../ui/components";
import { PickerSheet, type PickerOption } from "../../ui/Picker";
import type { PickerAnchor } from "../../ui/PickerPopover";
import { RoomEditor } from "./RoomEditor";
import type { useRoomList } from "./room-lists";
import { useRoomControl } from "./useRoomControl";

export function useRoomListMenu(
  { rooms, canEdit, canArchive }: Pick<ReturnType<typeof useRoomList>, "rooms" | "canEdit" | "canArchive">,
  onRefresh: () => void,
) {
  const [selection, setSelection] = useState<{ id: string; anchor: PickerAnchor; visible: boolean }>();
  const open = useCallback((id: string, anchor: PickerAnchor) => setSelection({ id, anchor, visible: true }), []);

  const close = useCallback(() => {
    setSelection((selected) => selected && { ...selected, visible: false });
  }, []);

  const available = canEdit || canArchive;
  const room = selection && available ? rooms?.find((item) => item.id === selection.id && !item.archived) : undefined;

  return {
    open: available ? open : undefined,
    menu: room && selection && (
      <RoomListActions
        key={room.id}
        room={room}
        anchor={selection.anchor}
        visible={selection.visible}
        canEdit={canEdit}
        canArchive={canArchive}
        onClose={close}
        onRefresh={onRefresh}
      />
    ),
  };
}

function RoomListActions({
  room,
  anchor,
  visible,
  canEdit,
  canArchive,
  onClose,
  onRefresh,
}: {
  room: ui.BotRoom;
  anchor: PickerAnchor;
  visible: boolean;
  canEdit: boolean;
  canArchive: boolean;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { online } = useSession();
  const [editing, setEditing] = useState(false);
  const control = useRoomControl(room, onClose, onRefresh);
  const disabled = !online || control.busy;
  const options: PickerOption<"edit" | "archive">[] = [];

  if (canEdit) options.push({ value: "edit", label: "Edit group", icon: "pencil-square", disabled });

  if (canArchive) {
    options.push({ value: "archive", label: "Archive group", icon: "archive-box", tone: "danger", disabled });
  }

  return (
    <>
      <PickerSheet
        anchor={anchor}
        title={room.name}
        visible={visible}
        onClose={() => {
          if (!control.busy) onClose();
        }}
        closeOnSelect={false}
        footer={control.error ? <Notice error>{control.error}</Notice> : undefined}
        note={online ? undefined : "You’re offline. Reconnect to manage this group."}
        sections={[{ options }]}
        onSelect={(action) => {
          if (action === "edit") {
            onClose();
            setEditing(true);
          } else control.request({ action });
        }}
      />
      {editing && canEdit && (
        <RoomEditor room={room} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />
      )}
    </>
  );
}
