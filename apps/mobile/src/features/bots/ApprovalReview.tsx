import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { bots } from "@canopy/contracts";
import { approvalView, BOT_APPROVAL_OPTIONS, type ApprovalView } from "@canopy/domain/bot-chat";
import { Button, Field, Notice } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useUpdateBlocker } from "../updates/useUpdateBlocker";

function proposalFields(proposal: NonNullable<ApprovalView["botProposal"]>) {
  const policy = BOT_APPROVAL_OPTIONS.find((option) => option.value === proposal.approvalPolicy);

  return [
    { label: "Name", value: proposal.name },
    { label: "Model", value: proposal.model },
    { label: "Effort", value: proposal.effort || "Model default" },
    { label: "Instance", value: [proposal.provider, proposal.instance].filter(Boolean).join(" · ") },
    { label: "Web access", value: proposal.webAccess ? "On" : "Off" },
    { label: "Files", value: proposal.files ? "On" : "Off" },
    { label: "Ask for approval", value: policy?.label || proposal.approvalPolicy },
    { label: "Standing instructions", value: proposal.instructions || "No additional instructions." },
  ];
}

export function ApprovalDetails({
  action,
  fields,
  showAction = true,
}: Pick<ApprovalView, "action" | "fields"> & { showAction?: boolean }) {
  const c = useColors();

  return (
    <>
      {showAction && (
        <Text selectable style={[styles.label, { color: c.text }]}>
          {action}
        </Text>
      )}
      {fields.map((field, index) => (
        <View key={index} style={{ gap: 4 }}>
          <Text style={[styles.overlayMeta, { color: c.muted }]}>{field.label || "Detail"}</Text>
          <Text selectable style={[styles.overlay, { color: c.text }]}>
            {field.value}
          </Text>
        </View>
      ))}
    </>
  );
}

/** Sending edits returns a suggestion to the bot and declines the original action. */
export function ApprovalReview({
  approval,
  busy,
  error,
  onEdit,
  children,
}: {
  approval: bots.BotApproval;
  busy: boolean;
  error: string;
  onEdit: (text: string) => void;
  children: ReactNode;
}) {
  const view = approvalView(approval);
  const fields = view.botProposal ? proposalFields(view.botProposal) : view.fields;
  const [draft, setDraft] = useState<string>();
  useUpdateBlocker(() => draft !== undefined);

  function edit() {
    const longest = fields.reduce<string>(
      (best, field) => (field.value.length > Math.max(39, best.length) ? field.value : best),
      "",
    );

    const preview = longest || fields.map((f) => (f.label ? `${f.label}: ${f.value}` : f.value)).join("\n");
    setDraft(view.botProposal?.instructions ?? preview);
  }

  return (
    <>
      <ApprovalDetails action={view.action} fields={fields} />
      {view.botProposal && <Notice>The new bot’s replies may incur costs.</Notice>}
      {error ? <Notice error>{error}</Notice> : null}
      {draft === undefined ? (
        <>
          <Button title="Edit" disabled={busy} onPress={edit} />
          {children}
        </>
      ) : (
        <>
          <Field
            label="Your version"
            multiline
            editable={!busy}
            value={draft}
            maxLength={32000}
            onChangeText={setDraft}
          />
          <Notice>Sending edits declines this action and sends your version to the bot.</Notice>
          {draft.length > 32000 && <Notice error>Shorten your version to fit the 32,000-character limit.</Notice>}
          <View style={[styles.row, { flexWrap: "wrap" }]}>
            <Button title="Cancel" disabled={busy} onPress={() => setDraft(undefined)} />
            <Button
              title="Send edits"
              variant="primary"
              busy={busy}
              disabled={!draft.trim() || draft.length > 32000}
              onPress={() => onEdit(draft.trim())}
            />
          </View>
        </>
      )}
    </>
  );
}
