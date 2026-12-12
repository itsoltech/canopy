import { useRef } from "react";
import { Keyboard } from "react-native";
import { PermissionMode, Provider, type ui, type SandboxProfileBinding } from "@canopy/contracts";
import { acpFullAccessConfirmation } from "@canopy/ui/acp-agent";
import { pickPermission } from "../threads/permissions";
import type { ModelChoice, ModelSection } from "./catalog";
import { ComposerAgentFooter } from "./ComposerAgentFooter";
import { ModelRefreshButton } from "./ModelRefreshButton";
import { ModelPickerSheet } from "./ModelPicker";

export function ComposerAgentSheet({
  worker,
  visible,
  onClose,
  onCloseForConfirmation = onClose,
  sections,
  choice,
  onModel,
  effort,
  canResetEffort,
  onEffort,
  serviceTier,
  inheritedServiceTier,
  hasConfiguredSpeed,
  onSpeed,
  permission,
  provider,
  sandbox,
  onPermission,
  preferFavorites,
}: {
  worker: ui.Worker | undefined;
  visible: boolean;
  onClose: () => void;
  /** From Agent options, dismiss to the composer so the system confirmation can open. */
  onCloseForConfirmation?: () => void;
  sections: ModelSection[];
  choice: ModelChoice | undefined;
  onModel: (choice: ModelChoice) => void;
  effort: string;
  canResetEffort: boolean;
  onEffort: (effort: string) => void;
  serviceTier: string;
  inheritedServiceTier?: string;
  hasConfiguredSpeed: boolean;
  onSpeed: (serviceTier: string) => void;
  permission: PermissionMode;
  provider?: Provider | undefined;
  sandbox?: SandboxProfileBinding | undefined;
  onPermission: (mode: PermissionMode) => void;
  preferFavorites?: boolean;
}) {
  const pending = useRef<(() => void) | null>(null);

  function choosePermission(mode: PermissionMode) {
    if (sandbox) return;

    if (mode === PermissionMode.FULL_ACCESS && mode !== permission) {
      pending.current = () =>
        pickPermission(
          mode,
          permission,
          onPermission,
          provider === Provider.ACP ? acpFullAccessConfirmation : undefined,
        );
      onCloseForConfirmation();

      return;
    }

    onPermission(mode);
  }

  return (
    <ModelPickerSheet
      title="Model and permissions"
      visible={visible}
      onClose={onClose}
      onDismiss={() => {
        const confirm = pending.current;
        pending.current = null;
        confirm?.();
      }}
      sections={visible ? sections : []}
      value={choice?.key}
      searchAction={(key) =>
        worker && <ModelRefreshButton key={worker.id} worker={worker} section={sections.find((s) => s.key === key)} />
      }
      instanceTabs
      showProfile
      preferFavorites={preferFavorites}
      closeOnSelect={false}
      onSelect={(next) => {
        Keyboard.dismiss();
        onModel(next);
      }}
      footer={
        visible ? (
          <ComposerAgentFooter
            {...{
              choice,
              effort,
              canResetEffort,
              onEffort,
              serviceTier,
              inheritedServiceTier,
              hasConfiguredSpeed,
              onSpeed,
              permission,
              provider,
              sandbox,
            }}
            onPermission={choosePermission}
          />
        ) : undefined
      }
    />
  );
}
