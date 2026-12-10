import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { randomUUID } from "expo-crypto";
import { Code, ConnectError } from "@connectrpc/connect";
import type { bots } from "@canopy/contracts";
import {
  BotSummaryRequest,
  type BotSummaryState,
  botSummaryCopy as copy,
  botSummaryFailure,
  botSummaryTimeoutMs,
} from "@canopy/domain/bot-chat";
import { useSession } from "../../state/session";
import { Button, Notice, Sheet } from "../../ui/components";
import { Markdown } from "../../ui/markdown";
import { useColors, useTypography } from "../../ui/theme";

export function BotSummarySheet({
  bot,
  visible,
  disabled,
  onClose,
}: {
  bot: bots.Bot;
  visible: boolean;
  disabled: boolean;
  onClose: () => void;
}) {
  const { client, online } = useSession();
  const c = useColors();
  const type = useTypography();
  const [request] = useState(() => new BotSummaryRequest());
  const [state, setState] = useState<BotSummaryState>({ kind: "confirm" });
  useEffect(() => () => request.close(), [request]);

  function run() {
    if (!client || !online || disabled) return;
    void request.run(
      `${bot.ownerUserId}:${bot.id}`,
      randomUUID,
      async (requestId, signal) =>
        (
          await client.api.summarizeBotConversation(
            { botId: bot.id, requestId },
            { signal, timeoutMs: botSummaryTimeoutMs },
          )
        ).summary,
      setState,
      (cause) => {
        const error = ConnectError.from(cause);

        return error.code === Code.Unimplemented ? copy.unavailable : botSummaryFailure(error.rawMessage);
      },
    );
  }

  function close() {
    onClose();

    if (state.kind === "done") setState({ kind: "confirm" });
  }

  return (
    <Sheet
      visible={visible}
      title={state.kind === "confirm" ? copy.title : state.kind === "done" ? copy.success : copy.action}
      onClose={close}
      footer={
        <>
          {state.kind === "confirm" && (
            <Button title={copy.confirm} variant="danger" disabled={!online || disabled} onPress={run} />
          )}
          {state.kind === "error" && (
            <Button title="Retry" variant="primary" disabled={!online || disabled} onPress={run} />
          )}
          <Button title={state.kind === "confirm" ? "Cancel" : "Close"} onPress={close} />
        </>
      }
    >
      {state.kind === "confirm" && <Text style={[type.body, { color: c.muted }]}>{copy.description}</Text>}
      {state.kind === "working" && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessibilityLiveRegion="polite">
          <ActivityIndicator color={c.muted} />
          <Text style={[type.body, { color: c.muted }]}>{copy.working}</Text>
        </View>
      )}
      {state.kind === "error" && <Notice error>{state.message}</Notice>}
      {state.kind === "done" &&
        (state.summary ? (
          <Markdown text={state.summary} />
        ) : (
          <Text style={[type.body, { color: c.muted }]}>{copy.superseded}</Text>
        ))}
    </Sheet>
  );
}
