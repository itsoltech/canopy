import type { PermissionMode, Provider, ui, SandboxProfileBinding } from "@canopy/contracts";
import type { ModelChoice, ModelSection } from "./catalog";
import { ComposerAgentFooter } from "./ComposerAgentFooter";
import { ModelRefreshButton } from "./ModelRefreshButton";
import { ModelPickerSheet } from "./ModelPicker";

export function ComposerAgentSheet({
  worker,
  visible,
  onClose,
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
  return (
    <ModelPickerSheet
      title="Model and permissions"
      visible={visible}
      onClose={onClose}
      sections={visible ? sections : []}
      value={choice?.key}
      searchAction={(key) =>
        worker && <ModelRefreshButton key={worker.id} worker={worker} section={sections.find((s) => s.key === key)} />
      }
      instanceTabs
      showProfile
      preferFavorites={preferFavorites}
      closeOnSelect={false}
      onSelect={onModel}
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
            onPermission={onPermission}
          />
        ) : undefined
      }
    />
  );
}
