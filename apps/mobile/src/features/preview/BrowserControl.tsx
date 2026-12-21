import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { AgentTool } from "@canopy/contracts";
import { BROWSER_MASKS_LOST } from "@canopy/domain/agent-tool-settings";
import { isEntityId } from "@canopy/domain/computers";
import { useOverviewThread } from "../../state/overview-threads";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { useAppActive } from "../../ui/active";
import { Alert, Button, IconButton, Notice } from "../../ui/components";
import { PickerRow } from "../../ui/Picker";
import { styles, useColors } from "../../ui/theme";
import { markBrowserControl } from "./browser-lock";
import { CloseBrowserTab } from "./CloseBrowserTab";
import { PreviewLayout } from "./PreviewLayout";
import { PreviewCanvas } from "./PreviewCanvas";
import { PrivateBrowserInput } from "./PreviewEditor";
import { browserControlCommands, sendPreviewInputs } from "./preview-commands";
import { useAgentPreview } from "./useAgentPreview";

export const localBrowserId = (id: string) => isEntityId(id) && !id.includes("~");

export const browserReturnedMessage =
  "You returned control. The agent can use visible controls on this site and ask you to take over again.";

interface ControlProps {
  threadId: string;
  handoffId: string;
  startOnOpen?: boolean;
  onReturned?: () => void;
  onClose: () => void;
}

function origin(url: string) {
  try {
    const site = new URL(url);

    if (site.protocol === "https:" || site.protocol === "http:") return site.origin;
  } catch {
    return;
  }
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 20, gap: 16 }}>
      {children}
    </ScrollView>
  );
}

// A route or pairing change ends control. Only a deliberate tap can start a fresh watch.
export function BrowserControl(props: ControlProps) {
  const { threadId, handoffId } = props;
  const { client, online, ready, pathEpoch } = useSession();
  const active = useAppActive();
  const focused = useIsFocused();
  const thread = useOverviewThread(threadId);
  const { workers } = useOverview();
  const worker = workers.find((item) => item.id === thread?.workerId);

  const allowed =
    !thread?.nodeId &&
    !worker?.nodeId &&
    localBrowserId(threadId) &&
    (handoffId === "manual" || localBrowserId(handoffId));

  const connection = useMemo(
    () =>
      active && focused && online && ready && allowed && client
        ? { client, pathEpoch, threadId, handoffId }
        : undefined,
    [active, focused, online, ready, allowed, client, pathEpoch, threadId, handoffId],
  );

  const [started, setStarted] = useState(props.startOnOpen ? connection : undefined);

  if (started && started === connection) return <ControlledStream {...props} />;

  return (
    <Panel>
      {!allowed ? (
        <Notice>Open the request on the computer that runs this thread.</Notice>
      ) : (
        <>
          {started && <Notice>Control disconnected. Reconnect to take control again.</Notice>}
          <BrowserTrust threadId={threadId} />
          {handoffId === "manual" && <Notice>Returning control here leaves any pending question unanswered.</Notice>}
          {!connection && <Notice>Reconnect to Canopy to continue.</Notice>}
          <Button
            title={started ? "Reconnect" : "Take control"}
            variant="primary"
            disabled={!connection}
            onPress={() => {
              if (connection) setStarted(connection);
            }}
          />
        </>
      )}
      <Button title="Close preview" onPress={props.onClose} />
    </Panel>
  );
}

export function BrowserTrust({ threadId }: { threadId: string }) {
  const thread = useOverviewThread(threadId);
  const { workers } = useOverview();
  const worker = workers.find((item) => item.id === thread?.workerId);

  return (
    <>
      {worker?.name && <Notice>Worker · {worker.name}</Notice>}
      <Notice>
        Only take control on a worker you trust. Canopy pauses the agent’s Browser tools. In project threads, the agent
        may still run shell commands.
      </Notice>
      <Notice>Closing Preview leaves the agent’s Browser tools paused. Reopen the browser to return control.</Notice>
    </>
  );
}

type Preview = ReturnType<typeof useAgentPreview>;

function ControlledStream({ threadId, handoffId, onClose, onReturned }: ControlProps) {
  const { queries } = useSession();

  const preview = useAgentPreview({
    threadId,
    browserHandoffId: handoffId,
    enabled: true,
    tool: AgentTool.BROWSER,
    shared: false,
  });

  const [confirming, setConfirming] = useState(false);
  const c = useColors();
  const { state } = preview;

  const held = state === "frame" || state === "ready";
  useEffect(() => {
    if (held) markBrowserControl(queries, threadId, true);
  }, [queries, threadId, held]);

  useEffect(() => {
    if (state !== "returned") return;
    markBrowserControl(queries, threadId, false);
    onReturned?.();
  }, [queries, threadId, state, onReturned]);

  if (state === "returned")
    return (
      <Panel>
        <Text accessibilityLiveRegion="polite" style={[styles.overlay, { color: c.text }]}>
          {browserReturnedMessage}
        </Text>
        <Button title="Close preview" onPress={onClose} />
      </Panel>
    );

  if (state === "error")
    return (
      <Panel>
        <Notice error>
          Canopy couldn’t confirm browser control. Check the connection and the worker’s Browser settings.
        </Notice>
        <Notice>The agent’s Browser tools may still be paused. Retry here or use Preview in the thread.</Notice>
        <Button
          title="Retry"
          onPress={() => {
            setConfirming(false);
            preview.retry();
          }}
        />
        <Button title="Close preview" variant="ghost" onPress={onClose} />
      </Panel>
    );

  if (state !== "frame" && state !== "ready")
    return (
      <Panel>
        <Text accessibilityLiveRegion="polite" style={[styles.overlay, { color: c.text }]}>
          {state === "returning" ? "Waiting for the worker to confirm the return…" : "Waiting for browser control…"}
        </Text>
      </Panel>
    );

  if (confirming)
    return (
      <Panel>
        <Text accessibilityRole="header" style={[styles.heading, { color: c.text }]}>
          Return control?
        </Text>
        <Notice>
          The agent can read filtered text from the visible page. On this site, it can follow links, click buttons and
          fill in fields that don’t need private information.
        </Notice>
        <Notice>
          Finish or clear private forms in every tab first. The agent can ask you to take over again for sensitive forms
          or CAPTCHAs.
        </Notice>
        <Notice>You handle payments. Returning control doesn’t confirm a payment.</Notice>
        <Button
          title="Return control"
          variant="primary"
          onPress={() => {
            setConfirming(false);
            preview.returnBrowser();
          }}
        />
        <Button title="Keep control" onPress={() => setConfirming(false)} />
      </Panel>
    );

  return <LiveBrowser preview={preview} onReturn={() => setConfirming(true)} />;
}

function LiveBrowser({ preview, onReturn }: { preview: Preview; onReturn: () => void }) {
  const [mode, setMode] = useState<"inspect" | "tabs" | "type" | "more">();
  const c = useColors();
  const { input, frame, uri, targets, targetId } = preview;
  const site = origin(preview.url);
  const inspecting = mode === "inspect";
  const typing = mode === "type" && !!site && !!frame;

  if (mode === "type" && !typing) setMode(undefined);
  const menu = mode === "tabs" || mode === "more";

  return (
    <PreviewLayout>
      <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
        <Text style={[styles.overlayMeta, { color: c.muted }]}>You have control</Text>
        <Text style={[styles.chrome, { color: c.text }]}>
          {site || (preview.url === "about:blank" ? "Blank page" : "Site unavailable")}
        </Text>
      </View>
      {preview.notice && !typing && !menu ? (
        <Alert tone="error" banner>
          {preview.notice}
        </Alert>
      ) : null}
      {menu ? (
        <BrowserMenu preview={preview} tabs={mode === "tabs"} close={() => setMode(undefined)} />
      ) : (
        <PreviewCanvas
          frame={frame}
          uri={uri}
          enabled={!typing}
          inspecting={inspecting}
          input={input}
          imageFailed={preview.imageFailed}
          onPaint={preview.painted}
        />
      )}
      <View style={{ paddingHorizontal: 8, paddingVertical: 4, gap: 4, borderTopWidth: 1, borderColor: c.rule }}>
        {typing && site && frame ? (
          <PrivateBrowserInput
            key={JSON.stringify([targetId, site])}
            input={input}
            onClose={() => setMode(undefined)}
          />
        ) : menu ? (
          <Button title="Back to browser" onPress={() => setMode(undefined)} />
        ) : (
          <>
            <View style={[styles.row, { justifyContent: "space-between", gap: 0 }]}>
              <IconButton
                icon={inspecting ? "hand-raised" : "magnifying-glass"}
                label={inspecting ? "Control app" : "Inspect preview"}
                onPress={() => setMode(inspecting ? undefined : "inspect")}
              />
              <IconButton
                icon="globe-alt"
                label="Choose browser tab"
                disabled={!targets.length}
                onPress={() => setMode("tabs")}
              />
              {browserControlCommands.quick.map(
                (command) =>
                  command.icon && (
                    <IconButton
                      key={command.label}
                      icon={command.icon}
                      label={command.label}
                      onPress={() => sendPreviewInputs(input, command.inputs)}
                    />
                  ),
              )}
              <IconButton
                icon="keyboard"
                label="Type text"
                disabled={!frame || !site}
                onPress={() => setMode("type")}
              />
              <IconButton icon="ellipsis-horizontal" label="Show more controls" onPress={() => setMode("more")} />
            </View>
            <Button title="Return control" disabled={preview.notice === BROWSER_MASKS_LOST} onPress={onReturn} />
          </>
        )}
      </View>
    </PreviewLayout>
  );
}

function BrowserMenu({ preview, tabs, close }: { preview: Preview; tabs: boolean; close: () => void }) {
  const { more } = browserControlCommands;

  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 8 }}>
      {tabs
        ? preview.targets.map((target) => (
            <PickerRow
              key={target.id}
              option={{
                value: target.id,
                label: target.label,
                wrapLabel: true,
                accessory: <CloseBrowserTab target={target} input={preview.input} onClose={close} />,
              }}
              checkable="radio"
              selected={target.id === preview.targetId}
              onPress={() => {
                sendPreviewInputs(preview.input, [{ kind: "tab", text: target.id }]);
                close();
              }}
            />
          ))
        : more.map((command) => (
            <Button
              key={command.label}
              title={command.label}
              onPress={() => {
                sendPreviewInputs(preview.input, command.inputs);
                close();
              }}
            />
          ))}
    </ScrollView>
  );
}
