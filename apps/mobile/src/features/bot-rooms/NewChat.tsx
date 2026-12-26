import { useState } from "react";
import { View } from "react-native";
import { useLayout } from "../../state/layout";
import { Button } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useDiscovery } from "../explore/actions";
import { RoomEditor } from "./RoomEditor";
import { useRoomCapabilities } from "./room-lists";

export function NewChat({ landing = false }: { landing?: boolean }) {
  const { create } = useRoomCapabilities();
  const layout = useLayout();
  const discovery = useDiscovery();
  const anchor = usePickerAnchor();
  const [dialog, setDialog] = useState<"menu" | "room">();
  const close = () => setDialog(undefined);

  return (
    <>
      {landing ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
          <Button title="Create bot" variant="primary" onPress={() => discovery.bot()} />
          {create && <Button title="Create group" icon="user-group" onPress={() => setDialog("room")} />}
        </View>
      ) : (
        <Button
          ref={anchor}
          title={create ? "New chat" : "Create bot"}
          variant="ghost"
          icon="plus"
          size={layout.wide ? "sm" : "md"}
          multiline
          style={{ paddingVertical: 4 }}
          onPress={() => (create ? setDialog("menu") : discovery.bot())}
        />
      )}
      <PickerSheet
        anchor={anchor}
        title="New chat"
        visible={dialog === "menu" && create}
        onClose={close}
        sections={[
          {
            options: [
              { value: "bot", label: "Create bot", icon: "chat-bubble-left" },
              { value: "room", label: "Create group", icon: "user-group" },
            ],
          },
        ]}
        onSelect={(value: "bot" | "room") => (value === "bot" ? discovery.bot() : setDialog(value))}
      />
      {create && dialog === "room" && (
        <RoomEditor
          onClose={close}
          onSaved={(room) => {
            close();
            layout.open({ pathname: "/bot-room/[id]", params: { id: room.id } });
          }}
        />
      )}
    </>
  );
}
