import { useRef, useState } from "react";
import { PermissionMode } from "@canopy/contracts";
import { BOT_APPROVAL_OPTIONS, BOT_FULL_ACCESS_CONFIRMATION } from "@canopy/domain/bot-chat";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { pickPermission } from "../threads/permissions";

/** Update only the policy against the latest bot definition; the gateway decides what still needs approval. */
export function BotApprovalPolicy({ botId, disabled }: { botId: string; disabled: boolean }) {
  const { client, online } = useSession();
  const [open, setOpen] = useState(false);
  const anchor = usePickerAnchor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirmFullAccess = useRef(false);

  async function change(approvalPolicy: string) {
    if (!client || disabled || !online || busy) return;
    setBusy(true);
    setError("");

    try {
      const { bot } = await client.api.getBot({ botId });

      if (!bot?.configuration) throw new Error("Bot unavailable");
      await client.api.updateBot({
        botId,
        configuration: {
          ...bot.configuration,
          approvalPolicy,
          projectScope: undefined,
          trustedRunPermissions: undefined,
        },
      });
    } catch {
      setError("Could not change approval policy. Check the connection and retry.");
    } finally {
      setBusy(false);
    }
  }

  function confirmAfterDismiss() {
    if (!confirmFullAccess.current) return;
    confirmFullAccess.current = false;
    pickPermission(
      PermissionMode.FULL_ACCESS,
      PermissionMode.UNSPECIFIED,
      () => void change("full_access"),
      BOT_FULL_ACCESS_CONFIRMATION,
    );
  }

  return (
    <>
      <Button
        ref={anchor}
        size="sm"
        title="Change approval policy"
        disabled={disabled || !online}
        busy={busy}
        onPress={() => setOpen(true)}
      />
      {error && <Notice error>{error}</Notice>}
      <PickerSheet
        anchor={anchor}
        title="Ask for approval"
        visible={open}
        onClose={() => setOpen(false)}
        onDismiss={confirmAfterDismiss}
        sections={[
          {
            options: BOT_APPROVAL_OPTIONS.map((option) => ({
              ...option,
              ...(option.value === "full_access" && { tone: "danger" as const }),
            })),
          },
        ]}
        onSelect={(policy) => {
          if (policy === "full_access") confirmFullAccess.current = true;
          else void change(policy);
        }}
      />
    </>
  );
}
