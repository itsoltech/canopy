import { researchTextLimit, type ResearchConfig, type ResearchPlanReply } from "@canopy/domain/autoresearch";
import { randomUUID } from "expo-crypto";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useOverviewThread } from "../../../state/overview-threads";
import { useSession } from "../../../state/session";
import { AutoGrowingField } from "../../../ui/AutoGrowingField";
import { Button, Notice } from "../../../ui/components";
import { Markdown } from "../../../ui/markdown/Markdown";
import { useColors, useTypography } from "../../../ui/theme";
import { researchFailure, useResearchPlans } from "../resource";
import { ThreadLink } from "../ThreadLink";
import { Disclosure } from "../Disclosure";
import { SetupValues, setupValues } from "./SetupValues";
import type { RunDraft } from "./config";

interface Props {
  draft: RunDraft;
  read: () => ResearchConfig | undefined;
  onApply: (config: ResearchConfig) => void;
}

interface Turn {
  id: string;
  draft: RunDraft;
  config: ResearchConfig;
  message: string;
  reply: ResearchPlanReply;
  applied?: boolean;
}

interface ComposerProps extends Props {
  message: string;
  setMessage: (text: string) => void;
}

function usePlanner({ draft, read, message, setMessage }: ComposerProps) {
  const plans = useResearchPlans();
  const { active, online } = useSession();
  const focused = useIsFocused();
  const [turn, setTurn] = useState<Turn>();
  const [earlier, setEarlier] = useState<Pick<Turn, "id" | "message" | "reply">[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const retry = useRef<{ id: string; draft: RunDraft; message: string } | null>(null);
  const running = turn?.reply.status === "running";
  const threadId = turn?.reply.threadId;
  const messageText = message || (turn?.reply.status === "failed" && turn.reply.suggestedReply) || "";
  useEffect(() => () => pending.current?.abort(), []);

  // The thread continues while covered. Resume reading the same turn when the screen returns.
  useEffect(() => {
    if (!turn || !running || !active || !focused || !online || error) return;
    const controller = new AbortController();
    let delay = 1500;
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      try {
        const reply = await plans.proposal(turn.id, turn.reply.threadId, controller.signal);

        if (controller.signal.aborted) return;

        if (reply.status === "running") {
          delay = Math.min(delay * 1.5, 6000);
          timer = setTimeout(() => void poll(), delay);
        } else setTurn({ ...turn, reply });
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(researchFailure(cause, "Couldn’t load the reply. Check your connection and try again."));
      }
    };

    timer = setTimeout(() => void poll(), delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, error, focused, online, plans, running, turn]);

  function editMessage(value: string) {
    setMessage(value);

    if (turn?.reply.suggestedReply) setTurn({ ...turn, reply: { ...turn.reply, suggestedReply: undefined } });
  }

  async function send() {
    const text = messageText.trim();

    if (!text || !online || running || pending.current) return;
    const config = read();

    if (!config) return;
    const controller = new AbortController();
    pending.current = controller;
    setSending(true);
    setError("");

    // Sending a turn can incur costs. Reuse its id after an uncertain response.
    if (retry.current?.draft !== draft || retry.current.message !== text)
      retry.current = { id: randomUUID(), draft, message: text };
    const { id } = retry.current;

    try {
      const reply = await plans.plan(id, config, text, threadId, controller.signal);

      if (controller.signal.aborted) return;

      if (turn) setEarlier((items) => [...items.slice(-2), { id: turn.id, message: turn.message, reply: turn.reply }]);
      setTurn({ id, message: text, config, draft, reply });
      setMessage("");
      retry.current = null;
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          researchFailure(cause, "Couldn’t confirm delivery. Check your connection and resend the same message."),
        );
    } finally {
      pending.current = null;

      if (!controller.signal.aborted) setSending(false);
    }
  }

  function reset() {
    retry.current = null;
    setTurn(undefined);
    setEarlier([]);
    setError("");
  }

  return {
    turn,
    threadId,
    earlier,
    running,
    sending,
    error,
    online,
    messageText,
    editMessage,
    send,
    reset,
    retry: () => setError(""),
    apply: () => {
      if (turn) setTurn({ ...turn, applied: true });
    },
  };
}

function Proposal({
  turn,
  config,
  onApply,
  draft,
}: { turn: Turn; config: ResearchConfig } & Pick<Props, "draft" | "onApply">) {
  const c = useColors();
  const before = setupValues(turn.config);
  const changes = setupValues(config);

  if (turn.config.autoAgents && !config.autoAgents)
    changes.set(config.mode === "measure" ? "Implementer model selection" : "Reviewer model selection", "Manual");

  for (const [label, value] of before) {
    if (changes.get(label) === value) changes.delete(label);
  }

  if (turn.applied) return <Notice>Proposal applied. Review the setup before validating it.</Notice>;

  if (turn.draft !== draft) return <Notice>The setup changed. Ask the agent to revise the proposal.</Notice>;

  if (!changes.size) return <Notice>The proposal matches your setup.</Notice>;

  return (
    <View style={[layout.group, layout.proposal, { backgroundColor: c.well }]}>
      <SetupValues values={changes} />
      <Button size="sm" reserveTouchTarget title="Apply proposal" onPress={() => onApply(config)} />
    </View>
  );
}

function PlannerReply({ turn, ...props }: { turn: Turn } & Pick<Props, "draft" | "onApply">) {
  const { reply } = turn;
  const thread = useOverviewThread(reply.threadId);
  const c = useColors();
  const type = useTypography();
  const waiting = thread?.status === "waiting_input";

  return (
    <>
      <Text selectable style={[type.body, layout.message, { color: c.text, backgroundColor: c.well }]}>
        {turn.message}
      </Text>
      {reply.status === "running" ? (
        <Notice>{waiting ? "The agent needs input. Open the planning thread." : "Planning your research…"}</Notice>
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

export function Planner(props: Props) {
  const [message, setMessage] = useState("");
  const { projectId, workspaceId, agent } = props.draft;
  const placement = [projectId, workspaceId, agent?.provider, agent?.profileId, agent?.model].join("\n");

  // Keep the unsent message, but never send it to a thread bound to a previous placement.
  return <Composer key={placement} {...props} message={message} setMessage={setMessage} />;
}

function Composer(props: ComposerProps) {
  const { draft, onApply } = props;
  const plan = usePlanner(props);
  const ready = !!draft.agent?.model.trim() && (draft.mode !== "scenario" || !!draft.scenarioPath.trim());
  const canSend = ready && plan.online && !plan.running && !!plan.messageText.trim();

  return (
    <View style={layout.group}>
      {!!plan.earlier.length && (
        <Disclosure title="Earlier messages">
          {plan.earlier.map((item) => (
            <View key={item.id} style={layout.group}>
              <Notice>{item.message}</Notice>
              <Markdown text={item.reply.message} />
            </View>
          ))}
        </Disclosure>
      )}
      {plan.turn && (
        <PlannerReply
          turn={plan.turn}
          draft={draft}
          onApply={(config) => {
            plan.apply();
            onApply(config);
          }}
        />
      )}
      <AutoGrowingField
        label={plan.threadId ? "Reply to the agent" : "Plan with an agent"}
        value={plan.messageText}
        onChangeText={plan.editMessage}
        placeholder={
          plan.threadId
            ? "Message"
            : draft.mode === "sources"
              ? "What evidence would show that flexible hours reduce turnover?"
              : "Help me plan a faster search without losing accuracy."
        }
        maxLength={researchTextLimit}
        editable={!plan.sending}
        returnKeyType="default"
        submitBehavior="newline"
      />
      {!plan.threadId && (
        <Notice>
          {draft.mode === "scenario"
            ? "Ask about the scenario. Planning uses your selected model and can incur costs."
            : "Describe your goal or enter the setup yourself. Planning uses your selected model and can incur costs."}
        </Notice>
      )}
      {!ready && !!plan.messageText.trim() && (
        <Notice>
          {!draft.agent?.model.trim()
            ? "Choose a project, worker and model to send a message."
            : "Enter the scenario path to send a message."}
        </Notice>
      )}
      {!plan.online ? (
        <Notice error>Reconnect to your gateway to continue planning.</Notice>
      ) : (
        !!plan.error && <Notice error>{plan.error}</Notice>
      )}
      <View style={layout.row}>
        {plan.running && plan.error ? (
          <Button size="sm" title="Retry" disabled={!plan.online} onPress={plan.retry} />
        ) : (
          <Button
            size="sm"
            reserveTouchTarget
            title={plan.threadId ? "Send reply" : "Send message"}
            busy={plan.sending}
            disabled={!canSend}
            onPress={() => void plan.send()}
          />
        )}
        {!!plan.threadId && (!plan.running || !!plan.error) && (
          <Button
            title="Start new plan"
            size="sm"
            reserveTouchTarget
            variant="text"
            disabled={plan.sending}
            onPress={plan.reset}
          />
        )}
      </View>
    </View>
  );
}

const layout = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  group: { gap: 10 },
  message: { padding: 12, borderRadius: 8, alignSelf: "flex-end", maxWidth: "92%" },
  proposal: { padding: 12, borderRadius: 8 },
});
