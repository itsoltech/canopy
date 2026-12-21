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
import { automationStatus } from "../bots/useBotChatStatus";
import type { PreviewSource } from "./mini-preview";
import { ChatPreviewImage } from "./ChatPreviewImage";

export interface PreviewTask {
  key: string;
  turn: bots.BotPreviewTurn;
  source: PreviewSource | undefined;
}

// Each keyed row owns its pending request. Never retry a stop against a replacement turn.
function useStopTask({ turn: { threadId, turnId }, source }: PreviewTask) {
  const { client, online, ready } = useSession();
  const pending = useRef<AbortController | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);

  useEffect(() => () => pending.current?.abort(), []);
  const available = !!client && online && ready;

  async function stop() {
    if (!available || pending.current || (!threadId && !source?.botId)) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setStopFailed(false);
    setStopping(true);

    try {
      const options = { signal, timeoutMs: 15000 };

      if (source?.botId) await client.api.interruptBot({ botId: source.botId, expectedTurnId: turnId }, options);
      else await client.api.interruptThread({ threadId, expectedTurnId: turnId }, options);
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
  const request = useStopTask(props.task);

  return active ? <TaskBar {...props} {...request} /> : null;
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

  const narrow = useWindowDimensions().width < 380;
  const direct = !turn.threadId;
  const title = direct ? "" : thread?.title || "Untitled thread";
  const canExpand = !direct || !!source;
  const { tool, heading, computer, label, description } = automationStatus(turn, source);

  const icon =
    tool === AgentTool.BROWSER ? "globe-alt" : tool === AgentTool.DEVICE ? "device-mobile" : "computer-desktop";

  useEffect(() => {
    if (!open) return;
    const subscription = Keyboard.addListener("keyboardDidShow", () => setOpen(false));

    return () => subscription.remove();
  }, [open]);

  const notice = stopFailed && (
    <Alert tone="error" banner>
      {direct ? "Couldn’t stop the reply. Try again." : "Couldn’t stop the task. Check the thread and try again."}
    </Alert>
  );

  const stopButton = !!turn.desktopComputer.trim() && (
    <Button
      size="sm"
      title={direct ? "Stop reply" : "Stop task"}
      icon="stop"
      label={direct ? "Stop reply" : `Stop task on ${turn.desktopComputer} · ${title}`}
      disabled={!available || stopping}
      busy={stopping}
      onPress={() => void stop()}
    />
  );

  return (
    <View>
      <View style={[styles.row, { gap: 6 }]}>
        <Pressable
          disabled={!canExpand}
          accessibilityRole={canExpand ? "button" : "text"}
          accessibilityLabel={direct ? description : `${description}, ${title}`}
          accessibilityLiveRegion="polite"
          accessibilityHint={
            !canExpand ? undefined : open ? "Hide details" : source ? "Show preview" : "Show task details"
          }
          accessibilityState={canExpand ? { expanded: open } : {}}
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
          {canExpand && <Chevron vertical open={!open} size={14} color={c.muted} />}
        </Pressable>
        {next}
        {!direct && stopButton}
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
            large={fullscreen}
            viewer={{ viewerId, title: status, actions: stopButton, notice, onFullscreen: setFullscreen }}
          />
        </View>
      )}
      {turn.threadId ? (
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
      ) : (
        <Button
          size="sm"
          variant="text"
          title="Open full screen"
          icon="arrows-pointing-out"
          reserveTouchTarget
          onPress={() => setFullscreen(true)}
        />
      )}
    </View>
  );
}
