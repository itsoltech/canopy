import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { tips } from "@canopy/client-state/discovery/tips";
import { useAppearance } from "../../state/appearance";
import { toast } from "../../ui/toast-store";

export function useTips() {
  const { user, tipsEnabled, saving, update } = useAppearance();
  const general = user?.general;
  const supported = general?.tipsAndExamples !== undefined;

  async function change(enabled: boolean) {
    if (!supported || saving || enabled === tipsEnabled) return;
    const saved = await update({ general: create(ui.GeneralSettingsSchema, { ...general, tipsAndExamples: enabled }) });

    if (!saved) toast(tips.failed);
  }

  return { tipsEnabled, supported, disabled: !supported || saving, change };
}
