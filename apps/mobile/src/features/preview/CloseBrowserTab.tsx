import type { AgentPreviewInput, AgentPreviewTarget } from "@canopy/contracts";
import { IconButton } from "../../ui/Button";
import { sendPreviewInputs } from "./preview-commands";

export function CloseBrowserTab({
  target,
  input,
  onClose,
}: {
  target: AgentPreviewTarget;
  input: (value: AgentPreviewInput) => void;
  onClose: () => void;
}) {
  if (!target.canCloseTab) return null;

  return (
    <IconButton
      icon="x-mark"
      label={`Close tab “${target.label}”`}
      onPress={() => {
        sendPreviewInputs(input, [{ kind: "close-tab", text: target.id }]);
        onClose();
      }}
    />
  );
}
