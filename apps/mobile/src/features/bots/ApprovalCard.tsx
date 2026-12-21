import { ChatCard } from "./ChatCard";
import { useState } from "react";
import { Text, View } from "react-native";
import { ConnectError } from "@connectrpc/connect";
import { router } from "expo-router";
import { bots } from "@canopy/contracts";
import { approvalView } from "@canopy/domain/bot-chat";
import { create } from "@bufbuild/protobuf";
import { useSession } from "../../state/session";
import { Button, Field, Notice } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { Icon } from "../../ui/Icon";
import { RequestHeader } from "../../ui/RequestHeader";
import { ApprovalDetails, ApprovalReview } from "./ApprovalReview";
import { ApprovalRuleLink } from "./ApprovalRuleLink";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { styles, useColors } from "../../ui/theme";
import Animated from "react-native-reanimated";
import { useMotion } from "../../ui/motion";
import { Swap } from "../../ui/MotionViews";
import { BotQuestionForm } from "./BotQuestionWizard";
import { BotApprovalPolicy } from "./BotApprovalPolicy";

/** Which background run asked, and that a parked card's answer starts a new run. */
export function approvalOrigin(approval: bots.BotApproval) {
  const origin = `From ${approval.routineKind === "trigger" ? "event trigger" : "routine"} “${approval.routineTitle}”`;

  if (!approval.parked) return origin;

  return `${origin} · Your ${approval.kind === "question" ? "answer" : "decision"} starts a new run`;
}

type ApprovalCardProps = {
  approval: bots.BotApproval;
  readOnly?: boolean;
  singleRequest?: boolean;
  onAnswer?: ((request: bots.AnswerBotApprovalRequest) => Promise<bots.AnswerBotApprovalResponse>) | undefined;
};

function useApprovalResponse({ approval, readOnly = false, onAnswer }: ApprovalCardProps) {
  const { client } = useSession();
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The gateway refused a late answer: the request expired before its update arrived.
  const [late, setLate] = useState(false);

  async function respond(approve: boolean, text = answer, ruleOptionId = "") {
    if (busy || late || readOnly || approval.status !== "pending") return;
    setBusy(true);
    setError("");

    try {
      const request = create(bots.AnswerBotApprovalRequestSchema, {
        approvalId: approval.id,
        approve,
        answer: text,
        ruleOptionId,
      });

      await (onAnswer ? onAnswer(request) : client!.api.answerBotApproval(request));
    } catch (cause: unknown) {
      if (ConnectError.from(cause).rawMessage.includes("This request expired.")) setLate(true);
      else setError("Could not send your response. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return { answer, setAnswer, busy, error, late, respond };
}

const labels = {
  question: { title: "Question", accept: "Send answer", decline: "Skip" },
  approval: { title: "Approval required", accept: "Approve", decline: "Discard" },
  permission: { title: "Thread permission", accept: "Allow once", decline: "Deny" },
  desktop: { title: "Desktop access", accept: "Allow once", decline: "Deny" },
  browser: { title: "Agent Browser access", accept: "Allow once", decline: "Deny" },
  device: { title: "Device access", accept: "Allow once", decline: "Deny" },
};

const accessWarning = {
  desktop: "It can see other windows and use accounts you’re signed in to.",
  browser: "It can open sites, read pages and submit forms in its own browser session.",
  device: "It can see the screen and control apps on this device, including apps you’re signed in to.",
};

type AccessRule = bots.BotApprovalRule & { kind: keyof typeof accessWarning };

function isAccessRule(rule: bots.BotApprovalRule): rule is AccessRule {
  return rule.kind === "desktop" || rule.kind === "browser" || rule.kind === "device";
}

// Only the gateway's rule option binds an approval to a computer and, for Device, a particular device.
function accessOption(approval: bots.BotApproval) {
  if (approval.kind !== "approval" || approval.threadId || approval.ruleOptions.length !== 1) return;
  const [rule] = approval.ruleOptions;

  return rule && isAccessRule(rule) ? rule : undefined;
}

function confirmAccessRule({ label, kind }: AccessRule, allow: () => void) {
  confirm({
    title: kind === "browser" ? "Always allow Agent Browser access?" : `Always allow ${kind} access?`,
    description: `This bot can handle this task and future tasks ${label} without asking again. ${accessWarning[kind]}\n\nTo turn this off, choose Bot details → Edit bot → Allowed actions → Remove rule.`,
    confirm: "Always allow",
    action: allow,
  });
}

function permissionOutcome(status: string, late: boolean) {
  if (late) return "This request expired. No answer was sent.";

  if (status === "expired") return "This request expired.";

  if (status === "approved") return "Allowed";

  if (status === "discarded") return "Denied";

  return "";
}

function AllowedByRule({ approval, rule }: { approval: bots.BotApproval; rule: bots.BotApprovalRule }) {
  const c = useColors();
  const manage = () => router.push({ pathname: "/bot/[id]", params: { id: approval.botId, rule: rule.id } });

  if (isAccessRule(rule))
    return (
      <View style={{ paddingVertical: 8, gap: 4 }}>
        <Text style={[styles.meta, { color: c.muted }]}>Allowed by rule: {rule.label}</Text>
        <Button size="sm" variant="text" title="Manage rule" onPress={manage} />
      </View>
    );

  return (
    <Text style={[styles.meta, { color: c.muted, paddingVertical: 8 }]}>
      {approval.prompt.split("\n")[0]?.replace(/^Needs approval · /, "")} ·{" "}
      <ApprovalRuleLink botId={approval.botId} rule={rule} inline />
    </Text>
  );
}

export function ApprovalCard({ approval, readOnly = false, onAnswer, singleRequest }: ApprovalCardProps) {
  const c = useColors();
  const { answer, setAnswer, busy, error, late, respond } = useApprovalResponse({ approval, readOnly, onAnswer });
  const question = approval.kind === "question";
  const expired = late || approval.status === "expired";
  const { rise } = useMotion();

  if (approval.allowedByRule) return <AllowedByRule approval={approval} rule={approval.allowedByRule} />;

  const origin = approval.routineTitle ? (
    <Text style={[styles.meta, { color: c.muted }]}>{approvalOrigin(approval)}</Text>
  ) : null;

  if (question && approval.questions.length > 0)
    return (
      <ChatCard>
        {origin}
        <BotQuestionForm
          approval={approval}
          readOnly={readOnly}
          expired={expired}
          busy={busy}
          onRespond={(approve, text) => void respond(approve, text)}
        />
        {error ? <Notice error>{error}</Notice> : null}
      </ChatCard>
    );

  const access = accessOption(approval);
  const permission = !question && (approval.threadId || access) ? approvalView(approval) : undefined;
  const kind = question ? "question" : (access?.kind ?? (permission ? "permission" : "approval"));
  const review = singleRequest && kind === "approval" && !expired && !readOnly;

  const outcome = permission
    ? permissionOutcome(approval.status, late)
    : expired
      ? "Expired. The bot no longer needs an answer."
      : "";

  const actions = (
    <ApprovalActions
      outcome={outcome}
      kind={kind}
      busy={busy}
      readOnly={readOnly}
      canSend={!question || Boolean(answer.trim())}
      respond={(approve) => void respond(approve, approve ? answer : "")}
    />
  );

  return (
    <ChatCard>
      <RequestHeader expiresAt={approval.expiresAt} pending={!outcome}>
        <View style={styles.row}>
          <Icon name={question ? "hand-raised" : "shield-exclamation"} color={c.warning} />
          <Text style={[styles.label, { flex: 1, color: c.text }]}>{labels[kind].title}</Text>
        </View>
      </RequestHeader>
      {!singleRequest && kind === "approval" && (
        <BotApprovalPolicy
          botId={approval.botId}
          disabled={readOnly || busy || approval.status !== "pending" || expired}
        />
      )}
      {origin}
      {permission && <ApprovalDetails action={permission.action} fields={permission.fields} showAction={!access} />}
      {!review && !permission && (
        <Text selectable style={[styles.body, { color: c.text }]}>
          {approval.prompt}
        </Text>
      )}
      {question && !expired && (
        <Animated.View exiting={rise.exiting} style={{ gap: 12 }}>
          {approval.options.map((o) => (
            <Button key={o} multiline title={o} busy={busy} disabled={readOnly} onPress={() => void respond(true, o)} />
          ))}
          <Field label="Your answer" value={answer} onChangeText={setAnswer} editable={!readOnly} multiline />
        </Animated.View>
      )}
      {!review && error ? <Notice error>{error}</Notice> : null}
      {late && !permission && <Notice>This request expired. No answer was sent.</Notice>}
      {approval.threadId && (
        <Button
          title="Open thread"
          onPress={() => router.push({ pathname: "/thread/[id]", params: { id: approval.threadId } })}
        />
      )}
      {!singleRequest && !permission && !expired && approval.ruleOptions.length > 0 && (
        <ApprovalRulePicker
          approval={approval}
          disabled={readOnly || busy}
          onSelect={(id) => void respond(true, "", id)}
        />
      )}
      {review ? (
        <ApprovalReview approval={approval} busy={busy} error={error} onEdit={(text) => void respond(false, text)}>
          {actions}
        </ApprovalReview>
      ) : (
        actions
      )}
      {!singleRequest && !!access?.id && !!access.targetId && approval.status === "pending" && !late && (
        <Button
          title="Always allow"
          variant="ghost"
          multiline
          disabled={readOnly || busy}
          onPress={() => confirmAccessRule(access, () => void respond(true, "", access.id))}
        />
      )}
    </ChatCard>
  );
}

/** Replace the answer buttons with the outcome when the request closes. */
function ApprovalActions({
  outcome,
  kind,
  busy,
  readOnly,
  canSend,
  respond,
}: {
  outcome: string;
  kind: keyof typeof labels;
  busy: boolean;
  readOnly: boolean;
  canSend: boolean;
  respond: (approve: boolean) => void;
}) {
  const c = useColors();

  return (
    <Swap value={outcome || "open"}>
      {outcome ? (
        <Text accessibilityRole="text" style={[styles.meta, { minHeight: 44, paddingVertical: 12, color: c.muted }]}>
          {outcome}
        </Text>
      ) : (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Button
              title={labels[kind].decline}
              multiline={kind in accessWarning}
              busy={busy}
              disabled={readOnly}
              onPress={() => respond(false)}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              variant="primary"
              title={labels[kind].accept}
              multiline
              disabled={readOnly || !canSend}
              busy={busy}
              onPress={() => respond(true)}
            />
          </View>
        </View>
      )}
    </Swap>
  );
}

function ApprovalRulePicker({
  approval,
  disabled,
  onSelect,
}: {
  approval: bots.BotApproval;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const anchor = usePickerAnchor();
  const [visible, setVisible] = useState(false);

  return (
    <>
      <Button ref={anchor} title="Always allow…" disabled={disabled} onPress={() => setVisible(true)} />
      <PickerSheet
        anchor={anchor}
        title="Always allow an action"
        visible={visible}
        onClose={() => setVisible(false)}
        sections={[
          {
            options: approval.ruleOptions.map((rule) => ({
              value: rule.id,
              label: `Always allow ${rule.label}`,
              wrapLabel: true,
            })),
          },
        ]}
        onSelect={onSelect}
      />
    </>
  );
}
