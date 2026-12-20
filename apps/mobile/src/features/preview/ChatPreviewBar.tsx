import { useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Pressable, Text, useWindowDimensions, View } from "react-native";
import { router } from "expo-router";
import { AgentTool, type bots } from "@canopy/contracts";
import { useOverviewThread } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { Button, IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { Chevron, Swap } from "../../ui/MotionViews";
import { styles, useColors } from "../../ui/theme";
import { Alert } from "../../ui/Alert";
import { desktopStatus } from "../bots/useBotChatStatus";
import type { PreviewSource } from "./BotChatPreview";
import { ChatPreviewImage } from "./ChatPreviewImage";

export interface PreviewTask {
  key: string;
  turn: bots.BotPreviewTurn;
  source: PreviewSource | undefined;
}

// Each keyed row owns its pending request. Never retry a stop against a replacement turn.
function useStopTask({ threadId, turnId }: bots.BotPreviewTurn) {
  const { client, online, ready } = useSession();
  const pending = useRef<AbortController | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);

  useEffect(() => () => pending.current?.abort(), []);
  const available = !!client && online && ready;

  async function stop() {
    if (!available || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setStopFailed(false);
    setStopping(true);

    try {
      await client.api.interruptThread({ threadId, expectedTurnId: turnId }, { signal, timeoutMs: 15000 });
    } catch {
      if (!signal.aborted) setStopFailed(true);
    } finally {
      pending.current = null;

      if (!signal.aborted) setStopping(false);
    }
  }

  return { stop, stopping, available, stopFailed };
}

function NextTask({ index, count, next }: { index: number; count: number; next: () => void }) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Show next task"
      accessibilityValue={{ text: `${index + 1} of ${count}` }}
      onPress={next}
      style={({ pressed }) => [
        styles.row,
        { gap: 2, minWidth: 48, minHeight: 48, justifyContent: "center", opacity: pressed ? 0.65 : 1 },
      ]}
    >
      <Text style={[styles.overlayMeta, { color: c.muted, fontVariant: ["tabular-nums"] }]}>
        {index + 1}/{count}
      </Text>
      <Icon name="chevron-right" size={14} color={c.muted} />
    </Pressable>
  );
}

export function ChatPreviewBar({ tasks, viewerId }: { tasks: PreviewTask[]; viewerId: symbol }) {
  const [selected, select] = useState(tasks[0]?.key);

  const index = Math.max(
    0,
    tasks.findIndex((task) => task.key === selected),
  );

  const task = tasks[index];

  if (!task) return null;

  // Keep the selected turn if the order changes, but never expand a replacement.
  if (selected !== task.key) select(task.key);

  const next = tasks.length > 1 && (
    <NextTask index={index} count={tasks.length} next={() => select(tasks[(index + 1) % tasks.length]?.key)} />
  );

  return tasks.map((candidate) => (
    <TaskSlot
      key={candidate.key}
      task={candidate}
      active={candidate.key === task.key}
      viewerId={viewerId}
      next={next}
    />
  ));
}

interface BarProps {
  task: PreviewTask;
  next: ReactNode;
  viewerId: symbol;
}

// Switching away closes the picture but keeps any pending Stop attached to its original turn.
function TaskSlot({ active, ...props }: BarProps & { active: boolean }) {
  const request = useStopTask(props.task.turn);

  return active ? <TaskBar {...props} {...request} /> : null;
}

function taskStatus({ source, turn }: PreviewTask) {
  const computer = turn.desktopComputer.trim() || source?.computer;
  const tool = source?.selection.tool;
  const app = source?.desktopApp;
  const name = tool === AgentTool.BROWSER ? "Browser" : tool === AgentTool.DEVICE ? "Device" : app || "Desktop";
  const label = computer ? `${name} · ${computer}` : name;

  if (tool === AgentTool.BROWSER || tool === AgentTool.DEVICE || !computer) {
    return { heading: name, computer, label, description: label };
  }

  return { heading: app ? `Using ${app}` : "Working on", computer, label, description: desktopStatus(computer, app) };
}

function TaskBar({
  task,
  next,
  viewerId,
  stop,
  stopping,
  available,
  stopFailed,
}: BarProps & ReturnType<typeof useStopTask>) {
  const c = useColors();
  const { source, turn } = task;
  const thread = useOverviewThread(turn.threadId);
  const [open, setOpen] = useState(false);
  const [hadSource, setHadSource] = useState(!!source);

  if (hadSource !== !!source) {
    setHadSource(!!source);

    if (!source) setOpen(false);
  }

  const { heading, computer, label, description } = taskStatus(task);
  const narrow = useWindowDimensions().width < 380;
  const title = thread?.title || "Untitled thread";
  const tool = source?.selection.tool;

  const icon =
    tool === AgentTool.BROWSER ? "globe-alt" : tool === AgentTool.DEVICE ? "device-mobile" : "computer-desktop";

  useEffect(() => {
    if (!open) return;
    const subscription = Keyboard.addListener("keyboardDidShow", () => setOpen(false));

    return () => subscription.remove();
  }, [open]);

  const notice = stopFailed && (
    <Alert tone="error" banner>
      Couldn’t stop the task. Check the thread and try again.
    </Alert>
  );

  const stopButton = !!turn.desktopComputer.trim() && (
    <Button
      size="sm"
      title="Stop task"
      icon="stop"
      label={`Stop task on ${turn.desktopComputer} · ${title}`}
      disabled={!available || stopping}
      busy={stopping}
      onPress={() => void stop()}
    />
  );

  return (
    <View>
      <View style={[styles.row, { gap: 6 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${description}, ${title}`}
          accessibilityLiveRegion="polite"
          accessibilityHint={open ? "Hide details" : source ? "Show preview" : "Show task details"}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            if (!open) Keyboard.dismiss();
            setOpen(!open);
          }}
          style={({ pressed }) => [
            styles.row,
            { flex: 1, minWidth: 0, gap: 6, minHeight: 48, paddingVertical: 4, opacity: pressed ? 0.65 : 1 },
          ]}
        >
          {(!next || !narrow) && <Icon name={icon} color={c.muted} />}
          <View style={styles.fill}>
            <Swap value={heading}>
              <Text numberOfLines={1} style={[styles.chrome, { color: c.text }]}>
                {heading}
              </Text>
            </Swap>
            {!!computer && (
              <Text numberOfLines={1} style={[styles.meta, { color: c.muted }]}>
                {computer}
              </Text>
            )}
          </View>
          <Chevron vertical open={!open} size={14} color={c.muted} />
        </Pressable>
        {next}
        {stopButton}
      </View>
      {notice}
      {open && (
        <TaskDetails
          notice={notice}
          task={task}
          title={title}
          status={label}
          viewerId={viewerId}
          stopButton={stopButton}
        />
      )}
    </View>
  );
}

function TaskDetails({
  task,
  title,
  status,
  viewerId,
  stopButton,
  notice,
}: {
  task: PreviewTask;
  title: string;
  status: string;
  viewerId: symbol;
  stopButton: ReactNode;
  notice: ReactNode;
}) {
  const c = useColors();
  const { width, height } = useWindowDimensions();
  const { turn, source } = task;
  const [fullscreen, setFullscreen] = useState(false);

  const portrait = source?.selection.tool === AgentTool.DEVICE;
  const size = Math.min(height * (portrait ? 0.35 : 0.28), (width - 24) * (portrait ? 1 : 9 / 16));

  return (
    <View>
      {source && (
        <View style={{ height: size, borderRadius: 10, overflow: "hidden", backgroundColor: c.inset }}>
          <ChatPreviewImage
            source={source}
            fullscreen={fullscreen}
            viewerId={viewerId}
            title={status}
            actions={stopButton}
            notice={notice}
            onFullscreen={setFullscreen}
          />
        </View>
      )}
      <View style={[styles.row, { gap: 8, minHeight: 48 }]}>
        <Text numberOfLines={2} style={[styles.meta, styles.fill, { color: c.muted }]}>
          {title}
        </Text>
        <Button
          size="sm"
          variant="text"
          title="Open thread"
          reserveTouchTarget
          onPress={() => router.push({ pathname: "/thread/[id]", params: { id: turn.threadId } })}
        />
        {source && (
          <IconButton icon="arrows-pointing-out" label="Open full screen" onPress={() => setFullscreen(true)} />
        )}
      </View>
    </View>
  );
}
