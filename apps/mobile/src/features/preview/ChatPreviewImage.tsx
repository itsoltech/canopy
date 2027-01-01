import { useCallback, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { AgentTool, ui, type AgentPreviewEvent } from "@canopy/contracts";
import { confirmDevicePreview, devicePreviewRequest } from "@canopy/domain/agent-tool-settings";
import { paceBotPreviewAcks } from "@canopy/client-state/thread-preview-activity";
import { useSession } from "../../state/session";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { ReadOnlyPreviewImage } from "./PreviewCanvas";
import { Button } from "../../ui/Button";
import { styles, useColors } from "../../ui/theme";
import type { PreviewSource } from "./mini-preview";
import { useBrowserPaused } from "./browser-lock";
import { PreviewCursor } from "./PreviewCursor";
import { previewAcknowledgements } from "./preview-ack";
import { previewImageUri, validPreviewImage, type PreviewFrame } from "./preview-session";

interface Picture extends Omit<PreviewFrame, "firstFrameId"> {
  uri: string;
  stillFor?: string;
}

interface Pictures {
  latest?: Picture;
  observation?: Picture;
}

// One scope can span consecutive calls. An observation only belongs to the call that produced it.
function requestFor({ botId, turnId, threadId, selection: { tool, target } }: PreviewSource) {
  if (botId) return create(ui.WatchAgentPreviewRequestSchema, { botId, botTurnId: turnId });

  return create(ui.WatchAgentPreviewRequestSchema, {
    threadId,
    scope: {
      tool,
      app: target?.app,
      platform: target?.platform,
      deviceId: target?.deviceId,
      windowId: target?.windowId,
    },
    followAgent: tool === AgentTool.DESKTOP,
    clientAck: true,
    ...devicePreviewRequest(tool, false, target),
  });
}

function confirmedFrame(request: ui.WatchAgentPreviewRequest, event: AgentPreviewEvent) {
  if (!event.previewId || !event.frameId || !validPreviewImage(event)) return false;
  const target = event.targets.find((entry) => entry.id === event.targetId);

  // Older servers can ignore followAgent. Never substitute the owner's active window.
  if (request.followAgent) {
    if (event.mode !== "screenshots" || event.followingAgent === event.agentObservation) return false;

    if (event.agentObservation && event.cursor) return false;

    if (event.agentObservation && !event.targetId) return !event.targets.length;

    return !!event.targetId && target?.windowId === event.targetId;
  }

  if (event.followingAgent || event.agentObservation) return false;

  if (request.botId) return event.mode === "screenshots" && event.mimeType === "image/png" && !event.targetId;

  const scope = request.scope;

  if (scope?.tool !== AgentTool.DEVICE) return true;

  return (
    !!target &&
    (!scope.platform || scope.platform === target.platform) &&
    (!scope.deviceId || scope.deviceId === target.deviceId)
  );
}

function usePictures(source: PreviewSource, large: boolean) {
  const { client } = useSession();
  const [request] = useState(() => requestFor(source));
  const [pictures, setPictures] = useState<Pictures>({});
  const [failed, setFailed] = useState(false);

  const activity = useEffectEvent(() => ({
    large,
    admissionId: source.admissionId,
    heldTarget:
      source.settled && pictures.observation?.stillFor === source.admissionId
        ? pictures.observation.targetId
        : undefined,
  }));

  // Keep the tool's exact image when the call settles. Never reveal a live capture
  // that arrived behind it when a new admission expires the still.
  const { latest, observation } = pictures;

  if (observation && observation.stillFor !== source.admissionId) {
    setPictures(latest && !latest.stillFor ? { latest } : {});
  } else if (observation && source.settled && latest !== observation) {
    setPictures({ latest: observation, observation });
  }

  const fail = useCallback(() => {
    setPictures({});
    setFailed(true);
  }, []);

  useEffect(() => {
    if (!client || failed) return;
    const controller = new AbortController();
    const { signal } = controller;

    const { api } = client;

    async function watch() {
      const confirmed = confirmDevicePreview(request);

      const send = previewAcknowledgements(api, request.threadId, signal, () => {
        controller.abort();
        fail();
      });

      const acknowledge = request.clientAck
        ? paceBotPreviewAcks(signal, 10, (previewId, frameId) => send({ previewId, frameId }))
        : undefined;

      let previewId = "";
      let last = 0n;

      for await (const event of api.watchAgentPreview(request, { signal, timeoutMs: 0 })) {
        if (signal.aborted) return;

        if (event.browserHandoffId || event.browserReturned || !confirmed(event)) break;

        if (previewId && event.previewId !== previewId) break;
        previewId = event.previewId;

        if (event.state === "connecting" || event.state === "ready") {
          if (event.data.length) break;
          const { targetId, state } = event;
          setPictures((old) => {
            if (state !== "ready" || !old.latest) return {};

            // Browser can send the first frame before the tab list assigns its ID.
            if (request.scope?.tool === AgentTool.BROWSER && !old.latest.targetId)
              return { latest: { ...old.latest, targetId } };

            return targetId && old.latest.targetId === targetId ? old : {};
          });
          continue;
        }

        if (event.state !== "frame" || event.frameId <= last || !confirmedFrame(request, event)) break;
        last = event.frameId;
        const { targetId, frameId, width, height, cursor } = event;
        const { admissionId, heldTarget, large: enlarged } = activity();

        if (!event.agentObservation && heldTarget === targetId) {
          acknowledge?.(previewId, frameId, enlarged);
          continue;
        }

        const image: Picture = {
          uri: previewImageUri(event),
          previewId,
          viewportWidth: event.viewportWidth,
          viewportHeight: event.viewportHeight,
          mode: event.mode,
          width,
          height,
          cursor,
          targetId,
          frameId,
          ...(event.agentObservation && { stillFor: admissionId }),
        };

        setPictures((old) => {
          if (image.stillFor) return { latest: image, observation: image };

          if (old.observation?.targetId !== targetId || old.observation.stillFor !== admissionId)
            return { latest: image };

          return { latest: image, observation: old.observation };
        });
        acknowledge?.(previewId, frameId, enlarged);
      }
    }

    function disconnect() {
      if (signal.aborted) return;
      fail();
    }

    void watch().then(disconnect, disconnect);

    return () => controller.abort();
  }, [client, request, failed, fail]);

  return { picture: latest, failed, fail };
}

function PictureCursor({ picture }: { picture: Picture }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const scale = Math.min(size.width / picture.width, size.height / picture.height);

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}
      onLayout={({ nativeEvent: { layout } }) => setSize({ width: layout.width, height: layout.height })}
    >
      {scale > 0 && (
        <View style={{ width: picture.width * scale, height: picture.height * scale }}>
          <PreviewCursor
            cursor={picture.cursor}
            width={picture.width * scale}
            height={picture.height * scale}
            scale={0.45}
          />
        </View>
      )}
    </View>
  );
}

interface Props {
  source: PreviewSource;
  large: boolean;
  viewer?: Viewer;
}

interface Viewer {
  viewerId: symbol;
  title: string;
  actions: ReactNode;
  notice: ReactNode;
  onFullscreen: (open: boolean) => void;
}

// Move the picture into the viewer without restarting the watch or leasing another device.
function PassiveStream({ source, retry, large, viewer }: Props & { retry: () => void }) {
  const c = useColors();
  const pictures = usePictures(source, large);
  const fullscreen = large && !!viewer;

  const picture = (
    <PreviewContent {...pictures} source={source} retry={retry} fullscreen={fullscreen} viewer={viewer} />
  );

  // The thread's floating window owns its gestures and can grow without becoming a full-screen viewer.
  if (!viewer) return picture;

  const content = (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: c.inset }}>
      {picture}
    </View>
  );

  if (!fullscreen) return content;
  const { viewerId, title, onFullscreen, actions, notice } = viewer;

  return (
    <FullScreenViewer
      viewerId={viewerId}
      title={title}
      titleLines={2}
      closeLabel="Exit full screen"
      onClose={() => onFullscreen(false)}
      supportedOrientations={["portrait", "landscape"]}
      actions={actions}
    >
      {notice}
      {content}
    </FullScreenViewer>
  );
}

function PreviewContent({
  picture,
  failed,
  fail,
  source,
  retry,
  fullscreen,
  viewer,
}: ReturnType<typeof usePictures> & {
  source: PreviewSource;
  fullscreen: boolean;
  viewer: Viewer | undefined;
  retry: () => void;
}) {
  const c = useColors();

  if (failed)
    return (
      <>
        <Text style={[styles.overlay, { color: c.muted }]}>Preview unavailable</Text>
        <Button size="sm" title="Retry preview" onPress={retry} />
      </>
    );

  if (!picture) return <Text style={[styles.overlay, { color: c.muted }]}>Waiting for preview…</Text>;

  const key = picture.stillFor ? `still:${picture.frameId}` : `live:${picture.targetId}`;

  const image = (
    <View key={key} pointerEvents="none" style={{ flex: 1, alignSelf: "stretch" }}>
      <Image
        source={{ uri: picture.uri }}
        resizeMode="contain"
        fadeDuration={0}
        style={StyleSheet.absoluteFill}
        onError={fail}
      />
      {picture.cursor && <PictureCursor picture={picture} />}
    </View>
  );

  return (
    <>
      {fullscreen ? (
        <View key={key} style={{ flex: 1, alignSelf: "stretch" }}>
          <FullPicture picture={picture} fail={fail} />
        </View>
      ) : viewer ? (
        <Pressable
          accessible={false}
          onPress={() => viewer.onFullscreen(true)}
          style={{ flex: 1, alignSelf: "stretch" }}
        >
          {image}
        </Pressable>
      ) : (
        image
      )}
      {source.settled && picture.stillFor && (
        <Text style={[styles.overlayMeta, { color: c.muted, paddingBottom: 4 }]}>Last view</Text>
      )}
    </>
  );
}

function FullPicture({ picture, fail }: { picture: Picture; fail: () => void }) {
  const [firstFrameId] = useState(picture.frameId);

  const frame = useMemo(() => ({ ...picture, firstFrameId }), [picture, firstFrameId]);

  return <ReadOnlyPreviewImage frame={frame} uri={picture.uri} imageFailed={fail} />;
}

export function ChatPreviewImage(props: Props) {
  const { source } = props;
  const [attempt, retry] = useState(0);
  const paused = useBrowserPaused(source.threadId);
  const { tool, target } = source.selection;

  if (paused) return null;

  // Switching any part of the authority or target unmounts both the watch and the native image.
  const key = JSON.stringify([
    source.botId,
    source.botId && source.desktopApp,
    source.threadId,
    source.turnId,
    source.workerId,
    tool,
    target?.id,
    target?.platform,
    target?.app,
    target?.deviceId,
    target?.windowId,
    target?.deviceWorkerId,
    target?.deviceLeaseId,
    attempt,
  ]);

  return <PassiveStream key={key} {...props} retry={() => retry((n) => n + 1)} />;
}
