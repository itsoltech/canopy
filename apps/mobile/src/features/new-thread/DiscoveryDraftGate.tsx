import { create, equals } from "@bufbuild/protobuf";
import { findTask } from "@canopy/client-state/discovery/catalog";
import { PermissionMode, Provider, ui } from "@canopy/contracts";
import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import { useIsFocused } from "expo-router";
import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { styles, useColors } from "../../ui/theme";
import { attachmentBlocker } from "../attachments/useAttachmentDraft";
import { usePersistentMessage } from "../drafts/usePersistentMessage";
import { dismissDiscoveryGuide, type DraftInput } from "../explore/actions";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { ChatHeaderFrame } from "../navigation/ChatHeaderFrame";
import { ChatScreenFrame } from "../navigation/ChatScreenFrame";
import { hasDraftMessage } from "./useResumeDraft";

function destination(input: DraftInput, projects: ui.Project[], workers: ui.Worker[]) {
  const task = input.task && findTask(input.task);

  const scope = projects.filter(
    (project) =>
      !project.archivedAt &&
      (input.projectId
        ? project.id === input.projectId
        : input.workspaceId
          ? true
          : !project.nodeId &&
            (task && !task.destination && task.project ? project.kind === "project" : project.kind === "scratch")),
  );

  // A project-specific request must never silently select the first project in the overview.
  if (!input.projectId && !input.workspaceId && scope.length !== 1) return;

  const places = scope.flatMap((project) =>
    project.workspaces.filter(
      (workspace) =>
        (workspace.homeProjectId || workspace.projectId) === project.id &&
        (!input.workspaceId || workspace.id === input.workspaceId) &&
        (!input.workerId || workspace.workerId === input.workerId),
    ),
  );

  return places.find((place) => workers.some((w) => w.id === place.workerId && w.online && !w.revokedAt)) ?? places[0];
}

function initialPermission(input: DraftInput) {
  const task = input.task && findTask(input.task);

  return input.askFirst || (task && !task.destination && (task.tool || task.connector))
    ? PermissionMode.ASK
    : PermissionMode.READ_ONLY;
}

/** Resolve the shared draft before mounting the editor, its placement defaults or role effects. */
interface Props {
  input: DraftInput;
  finish: (replaced: boolean) => void;
}

function useIncomingDraft({ input, finish }: Props) {
  const { drafts } = useSession();
  const { projects, workers, loaded } = useOverview();
  const focused = useIsFocused();
  const message = usePersistentMessage(newThreadDraftTarget);
  const draft = message.persistent;
  const done = useRef(false);
  const target = destination(input, projects, workers);
  const requestId = draft.requestId;
  const choices = draft.choices;
  const files = draft.files.current;
  const value = draft.value.current;
  const previous = drafts?.placement.get(draft);

  const confirm =
    hasDraftMessage(draft) ||
    !equals(
      ui.ComposerDraftContentSchema,
      draft.content(),
      create(ui.ComposerDraftContentSchema, { clientRequestId: requestId }),
    );

  const pinned = input.projectId || input.workspaceId || input.workerId || input.task;

  const blocked =
    draft.locked || draft.creationRecoveryOwned || draft.reconciling
      ? "Finish sending the previous draft before replacing it."
      : (attachmentBlocker(files) ??
        (loaded && pinned && !target
          ? "This workspace is unavailable. Go back and choose another computer."
          : undefined));

  const ready = Boolean(drafts && loaded && !blocked);

  function keep() {
    if (done.current) return;
    done.current = true;
    dismissDiscoveryGuide();
    finish(false);
  }

  function replace() {
    if (
      !ready ||
      !drafts ||
      !focused ||
      done.current ||
      draft.locked ||
      draft.creationRecoveryOwned ||
      draft.reconciling ||
      draft.local.closed ||
      draft.requestId !== requestId ||
      draft.value.current !== value ||
      draft.choices !== choices ||
      draft.files.current !== files ||
      drafts.placement.get(draft) !== previous ||
      attachmentBlocker(draft.files.current)
    )
      return;

    done.current = true;
    message.restore({
      value: { text: input.message, mentions: [], quotes: [] },
      files: [],
      choices: {
        provider: Provider.UNSPECIFIED,
        providerProfileId: "",
        permissionMode: initialPermission(input),
        agentRole: "",
      },
    });

    if (target) drafts.placement.remember(draft, target, { taskId: input.task });
    finish(true);
  }

  useEffect(() => {
    if (!confirm) replace();
  });

  const project = projects.find((p) => p.id === previous?.projectId);
  const worker = workers.find((w) => w.id === previous?.workerId);

  const location = [project?.kind === "scratch" ? "No project" : project?.name, worker?.name]
    .filter(Boolean)
    .join(" · ");

  return { confirm, location, preview: value.text, ready, blocked, keep, replace };
}

export function DiscoveryDraftGate(props: Props) {
  const c = useColors();
  const { confirm, location, preview, ready, blocked, keep, replace } = useIncomingDraft(props);

  return (
    <ChatScreenFrame
      blurContent={false}
      header={
        <ChatHeaderFrame>
          <Text style={[styles.body, { color: c.text }]}>New thread</Text>
        </ChatHeaderFrame>
      }
    >
      <ScreenScroll contentContainerStyle={{ justifyContent: "center", flexGrow: 1 }}>
        {confirm || blocked ? (
          <View style={{ gap: 16 }}>
            {confirm && (
              <DiscoveryHint
                stage={2}
                text={
                  blocked
                    ? "Keep your draft and resolve the issue before trying the example."
                    : "Choose Replace draft to try the example. Choose Keep draft to end the guide."
                }
              />
            )}
            {confirm && (
              <View style={{ gap: 8 }}>
                <Text accessibilityRole="header" style={[styles.body, { color: c.text }]}>
                  Replace your unsent draft?
                </Text>
                {location ? <Text style={[styles.meta, { color: c.muted }]}>{location}</Text> : null}
                {preview ? (
                  <Text numberOfLines={3} style={[styles.body, { color: c.soft }]}>
                    {preview}
                  </Text>
                ) : null}
                <Text style={[styles.body, { color: c.soft }]}>
                  Replacing the draft removes its message, files and settings. You can edit the new message before
                  sending.
                </Text>
              </View>
            )}
            {blocked ? <Notice>{blocked}</Notice> : null}
            <Button title={confirm ? "Keep draft" : "Open new thread"} onPress={keep} />
            {confirm && <Button title="Replace draft" variant="danger" disabled={!ready} onPress={replace} />}
          </View>
        ) : (
          <Text style={[styles.meta, { color: c.muted }]}>Opening draft…</Text>
        )}
      </ScreenScroll>
    </ChatScreenFrame>
  );
}
