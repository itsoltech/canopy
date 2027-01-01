import { mapProjectIds } from "../config-sync/index.ts";
import { restrictLinkedApproval } from "../computers/agents-module-access.ts";
import { confirmRemoteBotHistory } from "../computers/runtime-mirrors.ts";
import { botMirrorCanResume } from "../bots/index.ts";
import { creationEvent } from "../core/thread-progress.ts";
import { clone, create, type DescMethod, type Message } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import { STEER_ATTACHMENTS, nodeRef, REMOTE_BOTS, splitId, THREAD_MIRROR } from "@canopy/domain/computers";
import { AsyncChannel } from "@canopy/transport";
import {
  THREAD_PROVIDER_SWITCH_CAPABILITY,
  AGENT_PREVIEW_FOLLOW_CAPABILITY,
  THREAD_EXACT_FILE_PATH_CAPABILITY,
  WORKSPACE_COPY_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { isExactThreadFilePath } from "@canopy/domain/thread-files";
import { Code, ConnectError } from "@connectrpc/connect";
import { Match } from "effect";
import { linkedMessage, mapIds, methodNamed, movedItems, qualify, unqualify } from "../computers/remote.ts";
import type { GatewayCore } from "../core/core.ts";
import { requireLinkedSandboxProfiles } from "./routed-sandbox.ts";
import { requireLinkedAgentRoles } from "./routed-agent-roles.ts";
import { redirected, single, target } from "./routed-context.ts";
import { ConfigIds } from "./routed-config.ts";
import { mirrorFirst, offlineThread, warmMirrorFirst } from "./routed-thread-mirror.ts";
import { announcedDeparture } from "@canopy/domain/computer-presence";
import { watchRemoteThread } from "../computers/thread-watch.ts";
import { boundRoutedThread } from "./routed-thread-batch.ts";
import { remoteAttachment, carryAttachments } from "./routed-attachments.ts";
import { forgetGitHub, offlineGitHub, rememberGitHub } from "./routed-github-cache.ts";
import { AGENT_PREVIEW_CLIENT_ACK, TARGETED_BOT_INTERRUPT, TARGETED_INTERRUPT } from "../computers/capabilities.ts";
import {
  isModuleListResponse,
  markModuleListFilter,
  projectModuleListProjects,
  requireModuleListPeer,
  requireSharedIssueProject,
  verifyModuleListResponse,
} from "./routed-module-lists.ts";
import { mapMoveIds } from "../computers/redirect-ids.ts";

export async function peerOf(core: GatewayCore, ref: string, method?: DescMethod, request?: Message) {
  if (!core.computers) throw new ConnectError("That computer is no longer linked", Code.NotFound);

  try {
    return (await core.computers.resolve(ref)).node_id;
  } catch (error) {
    // A thing that moved to a computer this one is not linked with: say where it went.
    let moved: string | undefined;

    if (method && request)
      mapMoveIds(method.input, request, (value, kind) => {
        const row = splitId(value).node === ref ? core.computers?.redirects.destination(kind, value) : undefined;
        moved ??= row && (row.home_name || "another computer");

        return value;
      });
    throw moved
      ? new ConnectError(`Moved to ${moved}, which isn't linked to this computer`, Code.FailedPrecondition)
      : error;
  }
}

/** One call to a thread's home. Shared projects keep their one id in both directions. A thing that moved is followed once. */
export async function* forward(
  core: GatewayCore,
  nodeId: string,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
  followed = false,
  live = false,
): AsyncGenerator<Message> {
  const projects = await (await ConfigIds.for(core, nodeId)).projects();

  try {
    for await (const message of home(core, nodeId, method, request, signal, live)) {
      mapProjectIds(method.output, message, (id) => (projects.known.has(splitId(id).id) ? projects.toLocal(id) : id));
      const self = core.computers && nodeRef(core.computers.hello().nodeId);

      if (self) mapIds(method.output, message, (id) => (splitId(id).node === self ? splitId(id).id : id));
      yield message;
    }
  } catch (error) {
    if (
      error instanceof ConnectError &&
      [Code.PermissionDenied, Code.NotFound, Code.FailedPrecondition].includes(error.code)
    )
      forgetGitHub(core.computers, nodeId, method);

    if (error instanceof ConnectError && [Code.Unavailable, Code.DeadlineExceeded].includes(error.code)) {
      // A reply lost after write admission is not an offline rejection. Preserve
      // uncertainty before presence decoration can turn it into FailedPrecondition.
      if (
        ["SendMessage", "SwitchThreadProvider", "CreateThread", "CreateThreadWithProgress"].includes(method.name) &&
        (error.code === Code.DeadlineExceeded || error.metadata.get("canopy-link-closed") === "true")
      )
        throw new ConnectError("Send not confirmed. Retry with the same request.", Code.DeadlineExceeded);

      if (method.name === "WatchThread" && core.computers?.canCall(nodeId))
        throw new ConnectError("Live updates for this thread are unavailable", error.code, {
          "canopy-error-scope": "thread",
        });
      const computer = await core.computers?.computer(nodeId);
      const announced = computer && announcedDeparture(computer.status);
      const attachment = ["GetAttachment", "GetThreadBlob", "GetVisual"].includes(method.name);
      throw new ConnectError(
        attachment && error.code === Code.Unavailable
          ? `Available when ${computer?.displayName || computer?.name || "the other computer"} is connected.`
          : computer?.unavailableReason || error.rawMessage,
        announced ? Code.FailedPrecondition : error.code,
        {
          "canopy-error-scope": "computer",
        },
      );
    }

    const moved = movedItems(error);

    if (!moved || followed || !core.computers) throw error;
    const requested = new Set<string>();
    mapMoveIds(method.input, request, (value, kind) => {
      const { id, node } = splitId(value);

      if (node === nodeRef(nodeId)) requested.add(`${kind}:${id.toLowerCase()}`);

      return value;
    });

    const applicable = moved.filter(
      (i) => i.fromNodeId === nodeId && requested.has(`${i.kind}:${i.itemId.toLowerCase()}`),
    );

    if (!applicable.length) throw error;
    await core.computers.redirects.learn(nodeId, applicable);
    const next = redirected(core, method, request);
    const node = next !== request ? target(method, next) : undefined;

    if (next === request) throw error;

    if (!node) {
      if (!core.computers.options.serve) throw error;
      yield* core.computers.options.serve(method, next, signal);

      return;
    }

    yield* forward(core, await peerOf(core, node, method, next), method, next, signal, true, live);
  }
}

/** A listed bot from the offline mirror carries its waiting card like ListBots on its home. */
const mirroredBot = (conversation: bots.BotConversation, bot: bots.Bot) =>
  create(bots.BotSchema, { ...bot, pendingApproval: conversation.approvals.findLast((a) => a.status === "pending") });

/** Ids become the home's, attachments uploaded here travel with the message; offline, the mirror answers reads. */
export async function* home(
  core: GatewayCore,
  nodeId: string,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
  live = false,
): AsyncGenerator<Message> {
  const computers = core.computers;

  if (!computers) throw new ConnectError("That computer is no longer linked", Code.NotFound);

  const offline = await offlineGitHub(computers, nodeId, method, request);

  if (offline) {
    yield offline;

    return;
  }

  // Pending decisions belong to the home. A transcript mirror can only seed a history watch.
  if (method.name === "WatchThread" && linkedMessage(ui.WatchThreadRequestSchema, request).requestsOnly) {
    yield* send(core, computers, nodeId, method, request, signal);

    return;
  }

  if (yield* warmMirrorFirst(computers, nodeId, method, request, signal)) return;

  if (
    yield* mirrorFirst(computers, nodeId, method, request, (input) =>
      send(core, computers, nodeId, method, input, signal),
    )
  )
    return;

  if (
    computers.capabilities(nodeId).includes(REMOTE_BOTS) &&
    (!computers.reachable().includes(nodeId) || (method.name === "ListBots" && !live))
  ) {
    if (method.name === "ListBots" || method.name === "GetBot" || method.name === "WatchBotConversation") {
      const snapshots = await computers.botMirror.conversations(nodeId);

      if (method.name === "ListBots") {
        yield create(bots.ListBotsResponseSchema, {
          bots: snapshots.flatMap((c) =>
            c.bot && (linkedMessage(bots.ListBotsRequestSchema, request).includeArchived || !c.bot.archived)
              ? [mirroredBot(c, c.bot)]
              : [],
          ),
        });
      } else {
        const id =
          method.name === "GetBot"
            ? linkedMessage(bots.GetBotRequestSchema, request).botId
            : linkedMessage(ui.GatewayService.method.watchBotConversation.input, request).botId;

        const snapshot = snapshots.find((s) => s.bot?.id === id);

        if (!snapshot)
          throw new ConnectError(
            "This bot has not been synced yet. Connect its computer to read it.",
            Code.Unavailable,
          );

        if (method.name === "GetBot") yield create(bots.GetBotResponseSchema, { bot: snapshot.bot });
        else {
          const watch = linkedMessage(bots.WatchBotConversationRequestSchema, request);

          if (watch.incremental && !botMirrorCanResume(snapshot.cursor, watch.cursor, splitId(id).id))
            throw new ConnectError("Connect the bot’s computer to refresh this conversation.", Code.Unavailable);
          const changes = new AsyncChannel<void>();

          const unsubscribe = computers.subscribe((c) => {
            if (c.nodeId === nodeId) changes.close();
          });

          const abort = () => changes.close();
          signal.addEventListener("abort", abort, { once: true });

          try {
            snapshot.historyReset = watch.beforeSeq > 0n;

            if (!watch.incremental) snapshot.cursor = "";

            if (watch.omitRoutineActivity) snapshot.messages = snapshot.messages.filter((m) => !m.routineActivity);
            yield snapshot;

            if (!signal.aborted && !computers.reachable().includes(nodeId))
              for await (const _ of changes) {
                /* wait for reconnect */
              }
          } finally {
            unsubscribe();
            signal.removeEventListener("abort", abort);
          }
        }
      }

      return;
    }
  }

  if (computers.capabilities(nodeId).includes(THREAD_MIRROR)) {
    if (!computers.reachable().includes(nodeId) && (yield* offlineThread(computers, nodeId, method, request, signal)))
      return;

    if (!live && method.name === "ListThreads") {
      const input = linkedMessage(ui.ListThreadsRequestSchema, request);
      const projects = await (await ConfigIds.for(core, nodeId)).projects();
      const shared = projects.known.has(splitId(input.projectId).id);

      const response = create(ui.ListThreadsResponseSchema, {
        threads: await computers.mirror.threads(
          nodeId,
          create(ui.ListThreadsRequestSchema, {
            ...input,
            projectId: shared ? "" : splitId(input.projectId).id,
          }),
        ),
      });

      if (shared) {
        mapProjectIds(method.output, response, projects.toLocal);
        response.threads = response.threads.filter((thread) => thread.projectId === projects.toLocal(input.projectId));
      }

      yield response;

      return;
    }

    if (!live && method.name === "GetOverview") {
      yield await computers.mirror.overview(nodeId, computers.reachable().includes(nodeId));

      return;
    }

    if (
      !computers.reachable().includes(nodeId) &&
      ["GetAttachment", "GetThreadBlob", "GetVisual"].includes(method.name)
    ) {
      const peer = await computers.computer(nodeId);
      throw new ConnectError(
        `Available when ${peer?.displayName || peer?.name || "the other computer"} is connected`,
        Code.Unavailable,
      );
    }
  }

  yield* send(core, computers, nodeId, method, request, signal);
}

/** The call itself: this computer's ids become the home's, and the answer's ids this computer's. */
async function* send(
  core: GatewayCore,
  computers: NonNullable<GatewayCore["computers"]>,
  nodeId: string,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
): AsyncGenerator<Message> {
  if (
    method.name === "SwitchThreadProvider" &&
    !computers.capabilities(nodeId).includes(THREAD_PROVIDER_SWITCH_CAPABILITY)
  )
    throw new ConnectError("Update Canopy on the linked computer to switch agents.", Code.Unimplemented);

  // An older home would ignore the turn ID and stop whatever is currently running.
  if (
    (method.name === "InterruptBot" &&
      linkedMessage(bots.InterruptBotRequestSchema, request).expectedTurnId &&
      !computers.capabilities(nodeId).includes(TARGETED_BOT_INTERRUPT)) ||
    (method.name === "InterruptThread" &&
      linkedMessage(ui.InterruptThreadRequestSchema, request).expectedTurnId &&
      !computers.capabilities(nodeId).includes(TARGETED_INTERRUPT))
  )
    throw new ConnectError("Update Canopy on the linked computer to stop a specific task.", Code.Unimplemented);

  requireLinkedSandboxProfiles(computers.capabilities(nodeId), method, request);
  requireLinkedAgentRoles(computers.capabilities(nodeId), method, request);
  const outbound = clone(method.input, request);
  await restrictLinkedApproval(core.linkedAgents, outbound, nodeId);

  const watch = method.name === "WatchAgentPreview" && linkedMessage(ui.WatchAgentPreviewRequestSchema, request);

  if (watch && watch.followAgent && !computers.capabilities(nodeId).includes(AGENT_PREVIEW_FOLLOW_CAPABILITY))
    throw new ConnectError("Update Canopy on the linked computer to follow the agent's window", Code.Unimplemented);

  if (
    (method.name === "AckAgentPreview" || (watch && watch.clientAck)) &&
    !computers.capabilities(nodeId).includes(AGENT_PREVIEW_CLIENT_ACK)
  )
    throw new ConnectError("Update Canopy on the linked computer to acknowledge preview frames", Code.Unimplemented);

  if (method.name === "WatchThreadFiles" && !computers.capabilities(nodeId).includes("thread_files_watch_v1"))
    throw new ConnectError("Update Canopy on the linked computer to watch file changes.", Code.Unimplemented);

  if (
    method.name === "ReadThreadFile" &&
    isExactThreadFilePath(linkedMessage(ui.ThreadFileRequestSchema, request).path.trim()) &&
    !computers.capabilities(nodeId).includes(THREAD_EXACT_FILE_PATH_CAPABILITY)
  )
    throw new ConnectError("Update Canopy on the linked computer to open this file link.", Code.Unimplemented);

  if (method.name === "CloneProject" && !computers.capabilities(nodeId).includes("git_clone_progress_v1"))
    throw new ConnectError("Update Canopy on the linked computer to see clone progress.", Code.FailedPrecondition);

  if (
    ["GetWorkspaceCopyManifest", "WorkspaceCopySource", "WorkspaceCopyTarget"].includes(method.name) &&
    !computers.capabilities(nodeId).includes(WORKSPACE_COPY_CAPABILITY)
  )
    throw new ConnectError("Update this computer to copy files", Code.FailedPrecondition);
  await carryAttachments(core, nodeId, method, outbound, signal);
  const ids = await ConfigIds.for(core, nodeId);

  if (
    (method.name === "AddProject" || method.name === "CloneProject") &&
    linkedMessage(ui.AddProjectRequestSchema, outbound).projectId &&
    !computers.capabilities(nodeId).includes("project_workspaces")
  )
    throw new ConnectError("Update Canopy on the linked computer to add workspaces there.", Code.FailedPrecondition);

  if (method.name === "AddProject" || method.name === "CloneProject" || method.name === "WorkspaceCopyTarget") {
    const projectId =
      method.name === "AddProject" || method.name === "CloneProject"
        ? linkedMessage(ui.AddProjectRequestSchema, outbound).projectId
        : linkedMessage(ui.WorkspaceCopyTargetRequestSchema, outbound).projectId;

    if (projectId && !splitId(projectId).node && !(await ids.projects()).known.has(projectId))
      throw new ConnectError(
        "Turn on Share configuration for this link before adding this project's workspace on the other computer.",
        Code.FailedPrecondition,
      );
  }

  const projects = await ids.projects();

  requireSharedIssueProject(request, projects.known);

  unqualify(method.input, outbound, nodeId, new Set([...projects.known, ...(await ids.proxies()).known]));

  if (!markModuleListFilter(request, outbound)) await ids.map(method.input, outbound, "toGlobal", true);

  if (
    method.name === "CreateThreadWithProgress" &&
    !computers.capabilities(nodeId).includes("thread_creation_progress_v1")
  ) {
    yield creationEvent("start_thread", "running");

    const result = await single<ui.CreateThreadResponse>(
      computers.remote(nodeId, methodNamed("CreateThread")!, outbound, signal),
    );

    const response = create(ui.CreateThreadProgressSchema, {
      ...creationEvent("start_thread", "completed"),
      thread: result.thread,
    });

    await ids.map(method.output, response, "toLocal");
    qualify(method.output, response, nodeId);
    yield response;

    return;
  }

  const requiresListV2 = requireModuleListPeer(computers, nodeId, request);

  const responses = Match.value(method.name).pipe(
    Match.when("WatchThread", () =>
      watchRemoteThread(computers, nodeId, linkedMessage(ui.WatchThreadRequestSchema, outbound), signal),
    ),
    Match.when("GetAttachment", () =>
      remoteAttachment(computers, nodeId, method, linkedMessage(ui.GetAttachmentRequestSchema, outbound), signal),
    ),
    Match.orElse(() => computers.remote(nodeId, method, outbound, signal)),
  );

  for await (const message of requiresListV2 ? verifyModuleListResponse(responses) : responses) {
    if (method.name === "SummarizeBotConversation" || method.name === "WatchBotConversation")
      await confirmRemoteBotHistory(computers, nodeId, method, outbound, message);

    if (method.name === "SendMessage" && !computers.capabilities(nodeId).includes(STEER_ATTACHMENTS)) {
      const sent = linkedMessage(ui.SendMessageRequestSchema, outbound);
      const response = linkedMessage(ui.SendMessageResponseSchema, message);

      if (sent.delivery === ui.MessageDelivery.STEER && sent.attachmentIds.length > 0 && response.turn)
        response.deliveryNote =
          "This computer cannot steer messages with files yet. Your message runs as the next turn.";
    }

    const shared = await projectModuleListProjects(message, ids, nodeId);

    if (!isModuleListResponse(message)) await ids.map(method.output, message, "toLocal");
    qualify(method.output, message, nodeId, shared);
    rememberGitHub(computers, nodeId, method, request, message);

    if (method.name === "WatchThread") yield* boundRoutedThread(linkedMessage(ui.ThreadUpdateSchema, message));
    else yield message;
  }
}
