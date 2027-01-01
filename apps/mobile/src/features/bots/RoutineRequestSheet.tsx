import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import type { bots, ui } from "@canopy/contracts";
import {
  defaultRoutineNotification,
  defaultRoutineTask,
  hasRoutineSource,
  ROUTINE_REQUEST_PREFIX,
  routineRequest,
  routineRequestIdentity,
  type RoutineTiming,
} from "@canopy/domain/bot-chat";
import { useSession } from "../../state/session";
import { Checkbox } from "../../ui/Checkbox";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { toast } from "../../ui/Toast";
import { useColors, useTypography } from "../../ui/theme";
import { BotFormSection } from "./BotFormSection";
import { RoutineSchedule } from "./RoutineSchedule";

const deliveryFailure = "Couldn’t confirm delivery. Check the chat before you try again.";

interface Props {
  source: ui.Quote | undefined;
  conversation: bots.BotConversation | undefined;
  disabled: boolean;
  onClose: () => void;
  onSent: () => void;
}

function useRoutineDelivery(
  { source, conversation, disabled, onClose, onSent }: Props,
  text: string,
  schedule?: RoutineTiming,
) {
  const { client, active, online } = useSession();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirmed, setConfirmed] = useState("");
  const request = useRef<AbortController | null>(null);
  const bot = conversation?.bot;
  const messages = conversation?.messages;

  const previous = useMemo(() => {
    const sent = new Map<string, string>();

    for (const message of messages ?? []) {
      if (
        message.senderId === "user" &&
        (source ? message.quotes.some((quote) => quote.sourceItemId === source.sourceItemId) : !message.quotes.length)
      )
        sent.set(message.text, message.id);
    }

    return sent;
  }, [messages, source]).get(text);

  const botId = bot?.id;

  const available = useMemo(
    () => !!botId && !!messages && (!source || hasRoutineSource(messages, botId, source)),
    [botId, messages, source],
  );

  const enabled = available && active && online && !!client && !disabled && !bot?.archived;
  const ready = enabled && !!text && !!schedule && (!previous || previous === confirmed);
  const current = useRef({ ready, previous, text });
  useLayoutEffect(() => {
    current.current = { ready, previous, text };
  });
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function send() {
    if (!client || !botId || !ready || !schedule || request.current || schedule.next <= Date.now()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);

    try {
      const digest = await digestStringAsync(
        CryptoDigestAlgorithm.SHA256,
        routineRequestIdentity(source ?? { sourceThreadId: botId, sourceItemId: "" }, text, previous ?? ""),
      );

      if (
        controller.signal.aborted ||
        !current.current.ready ||
        current.current.text !== text ||
        current.current.previous !== previous ||
        schedule.next <= Date.now()
      )
        return;

      // A routine is an independent message. Never acknowledge or clear the chat draft.
      await client.api.sendBotMessage(
        { botId, text, quotes: source ? [source] : [], clientRequestId: ROUTINE_REQUEST_PREFIX + digest },
        { signal: controller.signal, timeoutMs: 20_000 },
      );

      if (controller.signal.aborted) return;
      onSent();
      onClose();
      toast("Routine request sent");
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      request.current = null;

      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function close() {
    if (request.current) {
      request.current.abort();
      toast(deliveryFailure);
    }

    onClose();
  }

  const problem =
    source && !available
      ? "This reply is unavailable. Choose another reply."
      : !enabled
        ? "Wait until you can send messages in this chat."
        : failed
          ? deliveryFailure
          : "";

  return { busy, enabled, ready, send, close, problem, previous, confirmed, setConfirmed };
}

export function RoutineRequestSheet(props: Props) {
  const c = useColors();
  const type = useTypography();
  const [task, setTask] = useState(props.source ? defaultRoutineTask : "");

  const [notification, setNotification] = useState(
    props.source ? defaultRoutineNotification : "Send me the result after every run.",
  );

  const [schedule, setSchedule] = useState<RoutineTiming>();

  const text =
    schedule && task.trim() && notification.trim()
      ? routineRequest({ task, notification, withoutExample: !props.source, ...schedule })
      : "";

  const { busy, enabled, ready, send, close, problem, previous, confirmed, setConfirmed } = useRoutineDelivery(
    props,
    text,
    schedule,
  );

  return (
    <Sheet
      title="Send a routine request"
      visible
      onClose={close}
      footer={
        <>
          {!busy && problem ? <Notice error>{problem}</Notice> : null}
          <Button title="Send request" disabled={!ready} busy={busy} variant="primary" onPress={() => void send()} />
        </>
      }
    >
      <Notice>This request lets the bot schedule the task. One-time approvals don’t carry over.</Notice>
      {props.source && (
        <View style={[s.quote, { borderStartColor: c.line }]}>
          <Text style={[type.chrome, { color: c.text }]}>
            Example from {props.conversation?.bot?.configuration?.name || "this bot"}
          </Text>
          <Text numberOfLines={4} style={[type.small, { color: c.muted }]}>
            {props.source.text}
          </Text>
        </View>
      )}
      <Field
        label="Task"
        placeholder="What should the bot do each time?"
        multiline
        editable={!busy}
        value={task}
        maxLength={16000}
        style={s.input}
        returnKeyType="default"
        onChangeText={setTask}
      />
      <RoutineSchedule enabled={enabled} busy={busy} onChange={setSchedule} />
      <Field
        label="When to notify me"
        placeholder="When should the bot send you a message?"
        multiline
        editable={!busy}
        value={notification}
        maxLength={4000}
        style={s.input}
        returnKeyType="default"
        onChangeText={setNotification}
      />
      {text ? (
        <BotFormSection title="Preview request" disabled={busy}>
          <View style={s.preview}>
            <Text selectable style={[type.body, { color: c.text }]}>
              {text}
            </Text>
            {props.source && (
              <Text selectable style={[s.quote, type.small, { borderStartColor: c.line, color: c.muted }]}>
                {props.source.text}
              </Text>
            )}
          </View>
        </BotFormSection>
      ) : null}
      {previous && !busy ? (
        <Checkbox
          label="Send this request again"
          description="You already sent this request. Repeating it can create a second routine."
          checked={confirmed === previous}
          onChange={(value) => setConfirmed(value ? previous : "")}
        />
      ) : null}
    </Sheet>
  );
}

const s = StyleSheet.create({
  quote: { borderStartWidth: 2, paddingStart: 12, gap: 4 },
  input: { minHeight: 80, maxHeight: 160, textAlignVertical: "top" },
  preview: { gap: 12 },
});
