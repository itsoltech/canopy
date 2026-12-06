import { useRef } from "react";
import { PickerSheet } from "../../ui/Picker";
import { ThreadActionControls, type ThreadActionProps, type ThreadMenuAction } from "./ThreadActionControls";

export function ThreadActionsSheet({
  visible,
  onClose,
  ...actions
}: ThreadActionProps & { visible: boolean; onClose: () => void }) {
  const pending = useRef<ThreadMenuAction | undefined>(undefined);

  return (
    <ThreadActionControls {...actions}>
      {(sections, select) => (
        <PickerSheet
          title="Thread actions"
          visible={visible}
          onClose={onClose}
          sections={sections}
          onSelect={(action) => {
            pending.current = action;
          }}
          onDismiss={() => {
            const action = pending.current;
            pending.current = undefined;

            if (action) select(action);
          }}
        />
      )}
    </ThreadActionControls>
  );
}
