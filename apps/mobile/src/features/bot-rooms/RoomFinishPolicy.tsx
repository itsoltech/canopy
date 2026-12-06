import { Code, ConnectError } from "@connectrpc/connect";
import { finishModeLabel, finishPolicyOptions } from "@canopy/ui/finish-policy";
import { useLayoutEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useSession } from "../../state/session";
import { useSharedQuery } from "../../state/queries";
import { Button, Notice } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { useClock } from "../settings/display";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";
import { SettingsGroup, SettingChoice } from "../settings/SettingsGroup";
import { FinishFinding } from "./FinishFinding";
import { finishScope, useFinishAccess, useFinishFindings, type FinishScope } from "./finish-read";

interface Props {
  kind: FinishScope;
  id: string;
  projectId?: string;
  onJump?: ((id: string) => void) | undefined;
  onOpenThread?: ((id: string) => void) | undefined;
}

export function RoomFinishPolicy(props: Props) {
  const { session, epoch } = useSession();
  const access = useFinishAccess();

  if (!access.read || !session) return null;

  return (
    <Policy
      key={JSON.stringify([session.fingerprint, session.deviceId, epoch, props.kind, props.id])}
      {...props}
      writable={access.write}
      history={access.findings}
    />
  );
}

function Policy({
  kind,
  id,
  projectId,
  writable,
  history,
  onJump,
  onOpenThread,
}: Props & { writable: boolean; history: boolean }) {
  const { client, online, active, pairingSignal, expired } = useSession();
  const c = useColors();
  const t = useTypography();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  const [savingClient, setSavingClient] = useState<typeof client>();
  const busy = !!client && savingClient === client;
  const pending = useRef<AbortController | null>(null);

  const query = useSharedQuery(
    `GetBotFinishPolicy:${kind}:${id}:${projectId ?? ""}`,
    async (scopeSignal) => {
      const signal = AbortSignal.any([scopeSignal, pairingSignal]);
      const api = client!.domains.bots;

      const [policy, parent] = await Promise.all([
        api.getBotFinishPolicy({ scope: finishScope(kind, id) }, { signal }),
        kind === "room" && projectId
          ? api.getBotFinishPolicy({ scope: finishScope("project", projectId) }, { signal })
          : undefined,
      ]);

      return { policy, ceiling: parent?.effectiveMode ?? "off" };
    },
    !!client && online && active,
    0,
  );

  useLayoutEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [client],
  );
  const current = query.data?.policy;
  const ceiling = query.data?.ceiling ?? "off";

  const options = finishPolicyOptions(kind, ceiling);
  const canEdit = writable && online && active && !busy && !query.loading && !query.stale;

  async function save() {
    if (!client || !draft || !canEdit || pending.current) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, pairingSignal]);
    pending.current = controller;
    setError("");
    setSavingClient(client);

    try {
      await client.domains.bots.updateBotFinishPolicy({ scope: finishScope(kind, id), mode: draft }, { signal });

      if (!signal.aborted) {
        setDraft(undefined);
        await query.reload();
      }
    } catch (cause) {
      if (signal.aborted) return;

      if (ConnectError.from(cause).code === Code.Unauthenticated) void expired(client);
      else setError("Could not save the policy. Check the connection and retry.");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setSavingClient(undefined);
      }
    }
  }

  return (
    <SettingsGroup title="Finish checks">
      {query.error ? (
        <>
          <Notice error>Could not load finish checks.</Notice>
          <Button size="sm" title="Retry" onPress={() => void query.reload().catch(() => {})} />
        </>
      ) : !current ? (
        <Notice>{online ? "Loading policy…" : "Connect to load the policy."}</Notice>
      ) : draft === undefined ? (
        <View style={{ gap: 8 }}>
          <Text style={[t.body, { color: c.text }]}>
            {(current.mode === "inherit" ? "Project setting · " : "") + finishModeLabel(current.effectiveMode)}
          </Text>
          {writable && (
            <Button
              size="sm"
              title={current.mode === "off" && kind !== "room" ? "Enable finish checks" : "Change policy"}
              disabled={!canEdit}
              onPress={() => {
                setError("");
                setDraft(current.mode === "off" && kind !== "room" ? "correct" : current.mode);
              }}
            />
          )}
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <SettingChoice
            title="After a reply"
            value={draft}
            options={options}
            disabled={!canEdit}
            onChange={setDraft}
          />
          {error && <Notice error>{error}</Notice>}
          <Button
            size="sm"
            title="Save policy"
            disabled={!canEdit || !options.some((o) => o.value === draft)}
            onPress={() => void save()}
          />
          <Button size="sm" variant="ghost" title="Cancel" disabled={busy} onPress={() => setDraft(undefined)} />
        </View>
      )}
      {history && <FindingHistory {...{ kind, id, onJump, onOpenThread }} />}
    </SettingsGroup>
  );
}

function FindingHistory({ kind, id, onJump, onOpenThread }: Props) {
  const { online } = useSession();
  const c = useColors();
  const t = useTypography();
  const clock = useClock();
  const [showHistory, setShowHistory] = useState(false);
  const findings = useFinishFindings(kind, id, showHistory);

  return (
    <SettingsDisclosure title="Recent findings" open={showHistory} onOpenChange={setShowHistory}>
      {findings.failed ? (
        <>
          <Notice error>Could not load findings.</Notice>
          <Button title="Retry" size="sm" onPress={findings.retry} />
        </>
      ) : findings.loading ? (
        <Notice>Loading findings…</Notice>
      ) : !online ? (
        <Notice>Connect to view findings.</Notice>
      ) : !findings.items.length ? (
        <Notice>No recent findings.</Notice>
      ) : (
        findings.items.map((f) => (
          <View key={f.id} style={{ gap: 4 }}>
            <Text style={[t.small, { color: c.muted }]}>{clock.messageTime(new Date(Number(f.createdAtMs)))}</Text>
            <FinishFinding finding={f} onJump={onJump} />
            {kind === "project" && onOpenThread && f.actorId && (
              <Button size="sm" title="Open thread" variant="ghost" onPress={() => onOpenThread(f.actorId)} />
            )}
          </View>
        ))
      )}
    </SettingsDisclosure>
  );
}
