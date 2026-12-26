import { PickerAnchorContext } from "../../ui/PickerPopover";
import { NewThreadModelPicker, ProjectPicker } from "./NewThreadPickers";
import { PermissionPickerSheet } from "../threads/permissions";
import { NewThreadAgentSheet } from "./NewThreadAgentSheet";
import { NewThreadWorkspaceSheet } from "./NewThreadWorkspaceSheet";
import type { NewThreadMenu } from "./NewThreadDock";
import type { useNewThread } from "./useNewThread";

type State = ReturnType<typeof useNewThread>;

export function NewThreadSheets({
  state,
  picker,
  close,
  advisorDisabled,
}: {
  state: State;
  picker: NewThreadMenu;
  close: () => void;
  advisorDisabled: boolean;
}) {
  const { anchor, kind } = picker;

  return (
    <PickerAnchorContext value={anchor}>
      <ProjectPicker state={state} visible={kind === "project"} onClose={close} />
      <NewThreadWorkspaceSheet anchor={anchor} state={state} visible={kind === "workspace"} onClose={close} />
      <NewThreadModelPicker state={state} visible={kind === "model"} onClose={close} />
      <PermissionPickerSheet
        visible={kind === "permission"}
        onClose={close}
        value={state.permissionMode}
        provider={state.selected?.provider}
        onSelect={state.setPermission}
      />
      <NewThreadAgentSheet
        anchor={anchor}
        state={state}
        visible={kind === "agent"}
        advisorDisabled={advisorDisabled}
        onClose={close}
      />
    </PickerAnchorContext>
  );
}
