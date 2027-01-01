import { researchTextLimit, type ResearchConfig } from "@canopy/domain/autoresearch";
import { targetChange } from "@canopy/ui/autoresearch-plans";
import { useIsFocused } from "expo-router";
import { useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useOverviewThread } from "../../../state/overview-threads";
import { useSession } from "../../../state/session";
import { AutoGrowingField } from "../../../ui/AutoGrowingField";
import { Button, Notice } from "../../../ui/components";
import { Markdown } from "../../../ui/markdown/Markdown";
import { styles, useColors, useTypography } from "../../../ui/theme";
import { useResearchPlans } from "../resource";
import { ThreadLink } from "../ThreadLink";
import { Disclosure } from "../Disclosure";
import { SetupValues, proposalChanges } from "./SetupValues";
import type { RunDraft } from "./config";
import { sameSetup, type ResearchDraft, type Turn } from "./drafts";
import { useProposal } from "./useProposal";

interface Props {
  session: ResearchDraft;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  draft: RunDraft;
  read: () => ResearchConfig | undefined;
  onApply: (turn: Turn, config: ResearchConfig) => void;
}

type ReplyProps = Pick<Props, "draft" | "onApply"> & { turn: Turn; sending: boolean };

function Proposal({ turn, config, onApply, draft, sending }: ReplyProps & { config: ResearchConfig }) {
  const c = useColors();

  if (turn.applied) return <Notice>Proposal applied</Notice>;

  const changes = proposalChanges(turn.config, config);
  const target = targetChange(turn.config, config);
  const stale = !sameSetup(turn.draft, draft);

  if (!changes.size && !stale && !target) return <Notice>The proposal matches your setup.</Notice>;

  return (
    <View style={[layout.group, layout.proposal, { backgroundColor: c.well }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: c.text }]}>
        Proposed changes
      </Text>
      {target && <Notice>{target}</Notice>}
      {!!changes.size && <SetupValues values={changes} />}
      {stale ? (
        <Notice>The setup changed. Undo your edits or ask the agent to revise the proposal.</Notice>
      ) : (
        <Button variant="primary" title="Apply proposal" disabled={sending} onPress={() => onApply(turn, config)} />
      )}
    </View>
  );
}

function PlannerReply({ turn, ...props }: ReplyProps) {
  const { reply } = turn;
  const thread = useOverviewThread(reply.threadId);
  const c = useColors();
  const type = useTypography();
  const waiting = thread?.status === "waiting_input";

  return (
    <>
      {turn.message !== props.draft.question.trim() && (
        <Text selectable style={[type.body, layout.message, { color: c.text, backgroundColor: c.well }]}>
          {turn.message}
        </Text>
      )}
      {reply.status === "running" ? (
        <Notice>{waiting ? "The agent needs your input." : "Planning your research…"}</Notice>
      ) : reply.status === "failed" ? (
        <Notice error>{reply.message}</Notice>
      ) : (
        <>
          <Markdown text={reply.message} />
          {reply.config && <Proposal {...props} turn={turn} config={reply.config} />}
        </>
      )}
      <ThreadLink title="Open planning thread" id={reply.threadId} />
    </>
  );
}

export function Planner({ draft, session, editing, read, onApply, onEdit }: Props) {
  const plans = useResearchPlans();
  const { online } = useSession();
  const focused = useIsFocused();
  const plan = useSyncExternalStore(session.subscribe, session.getPlan);
  const { turn } = plan;
  const running = turn?.reply.status === "running";
  const threadId = turn?.reply.threadId;

  const message = plan.message || (turn?.reply.status === "failed" && turn.reply.suggestedReply) || "";

  const proposal = useProposal(session, turn);
  const error = plan.error || proposal.error;
  const canSend = focused && online && !running && !plan.sending && (!turn || !!message.trim());

  if (editing) {
    return (
      <View style={layout.group}>
        <Button size="sm" title="Return to planning" icon="arrow-left" variant="text" onPress={() => onEdit(false)} />
        {error ? (
          <Notice error>{error}</Notice>
        ) : running || plan.sending ? (
          <Notice>Planning your research…</Notice>
        ) : turn?.applied ? (
          <Notice>Proposal applied</Notice>
        ) : turn?.reply.status === "failed" ? (
          <Notice error>Planning failed. Check the agent’s reply.</Notice>
        ) : turn?.reply.config ? (
          <Notice>{sameSetup(turn.draft, draft) ? "Proposal ready" : "Setup changed since planning"}</Notice>
        ) : null}
      </View>
    );
  }

  function send() {
    if (!canSend || plan !== session.getPlan() || draft !== session.getSetup().fields) return;
    const config = read();

    if (config) void session.send(plans, config, message.trim() || config.question);
  }

  return (
    <View style={layout.group}>
      {!!plan.earlier.length && (
        <Disclosure title="Earlier messages">
          {plan.earlier.map((item) => (
            <View key={item.id} style={layout.group}>
              <Notice>{item.message}</Notice>
              <Markdown text={item.answer} />
            </View>
          ))}
        </Disclosure>
      )}
      {turn && <PlannerReply turn={turn} draft={draft} onApply={onApply} sending={plan.sending} />}
      {(running || plan.sending) && (
        <Notice>{plan.sending && "Sending message… "}You can leave and return via Autoresearch → Drafts.</Notice>
      )}
      {!!threadId && (
        <AutoGrowingField
          label="Reply to the agent"
          value={message}
          onChangeText={(text) => session.write(text)}
          placeholder="Ask a question or describe a change."
          maxLength={researchTextLimit}
          editable={!plan.sending}
          returnKeyType="default"
          submitBehavior="newline"
        />
      )}
      {!online ? (
        <Notice error>Reconnect to your gateway to continue planning.</Notice>
      ) : error ? (
        <Notice error>{error}</Notice>
      ) : (
        !running &&
        !plan.sending && (
          <Notice>
            {threadId
              ? "Replies use the selected model and may incur costs."
              : "Planning uses the selected model and may incur costs."}
          </Notice>
        )
      )}
      {!threadId ? (
        !plan.sending && (
          <>
            <Button title="Plan with agent" icon="sparkles" variant="primary" disabled={!canSend} onPress={send} />
            <Button title="Set up manually" onPress={() => onEdit(true)} />
          </>
        )
      ) : (
        <View style={layout.row}>
          {running && error ? (
            <Button size="sm" title="Retry" disabled={!online} onPress={proposal.retry} />
          ) : (
            <Button
              size="sm"
              reserveTouchTarget
              title="Send reply"
              busy={plan.sending}
              disabled={!canSend}
              onPress={send}
            />
          )}
          {(!running || !!error) && (
            <Button
              title="Start new plan"
              size="sm"
              reserveTouchTarget
              variant="text"
              disabled={plan.sending}
              onPress={() => session.reset()}
            />
          )}
        </View>
      )}
    </View>
  );
}

const layout = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  group: { gap: 10 },
  message: { padding: 12, borderRadius: 8, alignSelf: "flex-end", maxWidth: "92%" },
  proposal: { padding: 12, borderRadius: 8 },
});
