import { useRef, useState } from "react";
import { tips } from "@canopy/client-state/discovery/tips";
import { IconButton } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useTips } from "./useTips";

export function TipMenu({ onhide, hideLabel = tips.hide }: { onhide?: () => void; hideLabel?: string }) {
  const { tipsEnabled, disabled, change } = useTips();
  const [visible, setVisible] = useState(false);
  const anchor = usePickerAnchor();
  const pending = useRef("");

  if (!tipsEnabled) return null;

  return (
    <>
      <IconButton
        ref={anchor}
        size="sm"
        label={tips.options}
        icon="ellipsis-horizontal"
        onPress={() => setVisible(true)}
      />
      <PickerSheet
        title={tips.options}
        anchor={anchor}
        visible={visible}
        sections={[
          {
            options: [
              ...(onhide ? [{ value: "hide", label: hideLabel }] : []),
              { value: "disable", label: tips.disable, disabled },
            ],
          },
        ]}
        onSelect={(value) => {
          pending.current = value;
        }}
        onClose={() => setVisible(false)}
        onDismiss={() => {
          const action = pending.current;
          pending.current = "";

          if (action === "hide") onhide?.();

          if (action === "disable")
            confirm({
              title: tips.disable + "?",
              description: tips.confirm,
              confirm: tips.disable,
              danger: false,
              action: () => void change(false),
            });
        }}
      />
    </>
  );
}
