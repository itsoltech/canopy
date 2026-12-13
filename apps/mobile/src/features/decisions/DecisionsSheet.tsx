import { type ComponentRef, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { Keyboard, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { Button, Notice, Sheet } from "../../ui/components";
import { SheetDragContext } from "../../ui/SheetDragArea";
import { styles, useColors } from "../../ui/theme";
import { VisibilityScope } from "../../ui/viewport";
import { useUpdateBlocker } from "../updates/useUpdateBlocker";
import { compareDecisions, type Client, type Decision, type Source } from "./decision";
import { DecisionForm, type Outcome } from "./DecisionForm";
import { DecisionList, Waiting } from "./DecisionList";
import { useDecisionQueue } from "./useDecisionQueue";

export function DecisionsSheet({ onClose }: { onClose: () => void }) {
  const { client } = useSession();
  const { open, openThread } = useLayout();
  const destination = useRef<Source | undefined>(undefined);

  function dismiss() {
    const source = destination.current;
    onClose();

    if (!source || !client) return;

    if (source.kind === "thread") openThread(source.id);
    else open({ pathname: "/bot/[id]", params: { id: source.id } });
  }

  return (
    <Sheet title="Decisions" visible onClose={dismiss} scroll={false}>
      {client ? (
        <Queue
          client={client}
          onOpen={(source) => {
            destination.current = source;
          }}
        />
      ) : (
        <Notice>Reconnect to load requests.</Notice>
      )}
    </Sheet>
  );
}

function Queue({ client, onOpen }: { client: Client; onOpen: (source: Source) => void }) {
  const { close } = useContext(SheetDragContext);
  const c = useColors();
  const queue = useDecisionQueue(client);
  const [selected, setSelected] = useState<Decision>();
  const [visited, setVisited] = useState(() => new Set<string>());
  const [result, setResult] = useState<Outcome>();
  const [busy, setBusy] = useState(false);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const current = queue.decisions.find((d) => d.key === selected?.key);
  const others = queue.decisions.filter((d) => d.key !== selected?.key);
  const next = selected && (others.find((d) => compareDecisions(d, selected) > 0) ?? others[0]);
  const missing = queue.unavailable || queue.failed.some((s) => s.key === selected?.source.key);

  const source =
    current?.source ?? (selected && !missing && queue.canOpen(selected.source) ? selected.source : undefined);

  useUpdateBlocker(() => busy || queue.decisions.some((d) => visited.has(d.key) && d.label !== "Approval"));

  const choose = useCallback((decision?: Decision) => {
    Keyboard.dismiss();
    setSelected(decision);
    setResult(undefined);

    if (decision) setVisited((previous) => new Set(previous).add(decision.key));
  }, []);

  useLayoutEffect(() => {
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [selected?.key, result, !!current]);

  function open(source: Source) {
    onOpen(source);
    close();
  }

  return (
    <>
      {!selected && <DecisionList queue={queue} onSelect={choose} onOpen={open} />}
      {selected && (
        <View style={layout.navigation}>
          <Button
            title="Show list"
            size="sm"
            variant="ghost"
            icon="chevron-left"
            disabled={busy}
            onPress={() => choose()}
          />
          {next && <Button title="Review next" size="sm" disabled={busy} onPress={() => choose(next)} />}
        </View>
      )}
      <ScrollView
        ref={scroller}
        style={selected ? layout.detail : layout.hidden}
        contentContainerStyle={layout.content}
        keyboardShouldPersistTaps="handled"
      >
        {source && (
          <View style={layout.source}>
            <Text style={[styles.overlayMeta, { color: c.muted }]}>{source.origin}</Text>
            <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
              {source.name}
            </Text>
            <View style={layout.actions}>
              <View>{current && <Waiting createdAt={current.createdAt} />}</View>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                title={source.kind === "bot" ? "Open chat" : "Open thread"}
                onPress={() => open(source)}
              />
            </View>
          </View>
        )}
        {selected && !current && (
          <DecisionStatus decision={selected} result={result} busy={busy} missing={missing} loading={queue.loading} />
        )}
        {queue.decisions
          .filter((d) => visited.has(d.key))
          .map((decision) => (
            <VisibilityScope key={decision.key} visible={current?.key === decision.key}>
              <View style={current?.key === decision.key ? undefined : layout.hidden}>
                <DecisionForm
                  decision={decision}
                  onBusy={setBusy}
                  onSettled={(outcome) => {
                    setResult(outcome);
                    queue.settle(decision);
                  }}
                  onRefresh={() => queue.refreshSource(decision.source)}
                />
              </View>
            </VisibilityScope>
          ))}
      </ScrollView>
    </>
  );
}

function DecisionStatus({
  decision,
  result,
  busy,
  loading,
  missing,
}: {
  decision: Decision;
  result: Outcome | undefined;
  busy: boolean;
  loading: boolean;
  missing: boolean;
}) {
  if (busy) return <Notice>Sending answer…</Notice>;

  if (result === "resolved") return <Notice>Request resolved</Notice>;

  if (result === "expired" || (decision.expiresAt !== undefined && decision.expiresAt <= Date.now()))
    return <Notice>This request expired.</Notice>;

  if (!result && missing) return <Notice error>Could not load this request. Return to the list to try again.</Notice>;

  if (!result && loading) return <Notice>Checking request…</Notice>;

  return <Notice>This request is no longer open.</Notice>;
}

const layout = StyleSheet.create({
  navigation: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 12,
  },
  hidden: { display: "none" },
  detail: { flex: 1, minHeight: 0 },
  content: { padding: 20, gap: 16, width: "100%", maxWidth: 600, alignSelf: "center" },
  source: { gap: 4 },
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 },
});
