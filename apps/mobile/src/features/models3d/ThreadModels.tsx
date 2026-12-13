import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { ThreadFileChangeKind, type ui } from "@canopy/contracts";
import { workspaceChanges } from "@canopy/domain/workspace-changes";
import { useSession } from "../../state/session";
import { fileName } from "@canopy/domain/file-references";
import { modelViewOf, resolveModelView, type ModelView, type ModelRequest } from "@canopy/domain/model-view";
import type { Workspace } from "@canopy/domain/workspace";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { Switch } from "../../ui/Switch";
import { Button, IconButton } from "../../ui/Button";
import { styles, useColors } from "../../ui/theme";
import { WorkspaceContext } from "../workspace/context";
import { ModelPreview } from "./ModelPreview";

const validated = new WeakMap<ui.TimelineItem, ModelRequest | undefined>();

function requests(snapshot?: ui.ThreadSnapshot) {
  const hidden = new Set(snapshot?.turns.filter((turn) => turn.withdrawn || turn.rewindId).map((turn) => turn.id));
  const history: ModelRequest[] = [];

  for (const entry of snapshot?.items ?? []) {
    const item = entry.item;

    if (
      entry.inherited ||
      item?.content.case !== "agentBusCall" ||
      item.content.value.toolName !== "show_model" ||
      hidden.has(entry.turnId)
    )
      continue;

    if (!validated.has(entry)) {
      const view = modelViewOf(item);
      validated.set(entry, view && { id: item.itemId, seq: entry.firstSeq, view });
    }

    const request = validated.get(entry);

    if (request) history.push(request);
  }

  return history;
}

type History = {
  history: readonly ModelRequest[];
  open: (entry: ModelRequest) => void;
  viewing: boolean;
};

const Models = createContext<History | undefined>(undefined);
export const useThreadModels = () => useContext(Models);

function useHistory(snapshot?: ui.ThreadSnapshot) {
  const [history, setHistory] = useState(() => requests(snapshot));
  useEffect(() => {
    const next = requests(snapshot);

    if (next.length !== history.length || next.some((entry, index) => entry !== history[index])) setHistory(next);
  }, [snapshot, history]);

  return history;
}

/** Keep the viewer outside the virtualized timeline. Only new model requests change its context. */
export function ThreadWorkspace({
  workspace,
  snapshot,
  children,
}: {
  workspace: Workspace;
  snapshot?: ui.ThreadSnapshot;
  children: ReactNode;
}) {
  const history = useHistory(snapshot);
  const [selected, setSelected] = useState<ModelRequest>();

  const close = useCallback(() => setSelected(undefined), []);
  const initial = selected && history.find((entry) => entry.id === selected.id && entry.seq === selected.seq);

  useEffect(() => {
    if (selected && !initial) setSelected(undefined);
  }, [selected, initial]);

  const value = useMemo(
    () => (history.length ? { history, open: setSelected, viewing: !!initial } : undefined),
    [history, initial],
  );

  useEffect(
    () =>
      workspace.store.watchFiles((change) => {
        if (!change || (change.threadId === workspace.threadId && (change.checkoutChanged || change.revoked)))
          setSelected(undefined);
      }),
    [workspace],
  );

  return (
    <WorkspaceContext.Provider value={workspace}>
      <Models.Provider value={value}>
        {children}
        {initial && <GuidedModel threadId={workspace.threadId} history={history} initial={initial} onClose={close} />}
      </Models.Provider>
    </WorkspaceContext.Provider>
  );
}

export function ModelRequestAction({ itemId }: { itemId: string }) {
  const models = useThreadModels();
  const entry = models?.history.find((item) => item.id === itemId);

  if (!models || !entry) return null;

  return <Button title="Preview 3D" size="sm" onPress={() => models.open(entry)} />;
}

type Display = { command: ModelView; change?: ModelView; through: bigint; revision: number };

function display(history: readonly ModelRequest[], entry: ModelRequest, previous?: Display, live = false): Display {
  const index = history.indexOf(entry);
  const { command, refreshAt } = resolveModelView(history, index);
  const same = previous && command.path === previous.command.path;
  const refresh = same && refreshAt > previous.through;
  const change = same && !refresh && live ? resolveModelView(history, index, previous.through).command : undefined;

  return { command, change, through: entry.seq, revision: (previous?.revision ?? 0) + (refresh ? 1 : 0) };
}

function ModelNotice({ threadId, path, onClose }: { threadId: string; path: string; onClose: () => void }) {
  const { active, workspace } = useSession();
  const c = useColors();
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!active) return;
    const relative = path.slice(2);

    return workspaceChanges(workspace).retain(threadId, {
      directories: [],
      files: [relative],
      update(update) {
        if (update.changes.some((change) => change.kind === ThreadFileChangeKind.ROOT_CHANGED)) onClose();
        else if (
          update.changes.some(
            (change) => change.path === relative && change.kind !== ThreadFileChangeKind.DIRECTORY_INVALIDATED,
          )
        )
          setNotice("The file changed. Refresh the model.");
      },
      status: setStatus,
    });
  }, [workspace, active, threadId, path, onClose]);

  if (!notice && !status) return null;

  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[styles.meta, { color: c.muted, paddingHorizontal: 12, paddingBottom: 8 }]}
    >
      {notice || status}
    </Text>
  );
}

function GuidedModel({
  threadId,
  history,
  initial,
  onClose,
}: {
  threadId: string;
  history: readonly ModelRequest[];
  initial: ModelRequest;
  onClose: () => void;
}) {
  const c = useColors();
  const [following, setFollowing] = useState(false);
  const [current, setCurrent] = useState(() => display(history, initial));
  const { command, change, revision } = current;
  const path = command.path;
  const source = useMemo(() => ({ threadId, path }), [threadId, path]);
  const latest = history.at(-1);

  useEffect(() => {
    if (following && latest && latest.seq > current.through) setCurrent(display(history, latest, current, true));
  }, [latest, history, following, current]);

  function follow(value: boolean) {
    if (value && latest) setCurrent(display(history, latest, current));
    setFollowing(value);
  }

  return (
    <FullScreenViewer
      title={fileName(path)}
      onClose={onClose}
      actions={
        <IconButton
          icon="arrow-path"
          label="Refresh model"
          onPress={() => setCurrent({ ...current, revision: revision + 1 })}
        />
      }
    >
      <View style={[styles.row, { paddingHorizontal: 12, gap: 12 }]}>
        <Text style={[styles.body, { color: c.text, flex: 1 }]}>Follow agent</Text>
        <Switch label="Follow agent" size="sm" value={following} onChange={follow} />
      </View>
      {command.caption && (
        <ScrollView style={{ maxHeight: "24%", flexGrow: 0 }}>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.body, { color: c.body, paddingHorizontal: 12, paddingBottom: 8 }]}
          >
            {command.caption}
          </Text>
        </ScrollView>
      )}
      <ModelNotice key={JSON.stringify(["notice", path, revision])} threadId={threadId} path={path} onClose={onClose} />
      <ModelPreview key={JSON.stringify([path, revision])} source={source} command={command} change={change} />
    </FullScreenViewer>
  );
}
