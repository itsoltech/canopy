import { useRef, useState } from "react";
import { Pressable, Text } from "react-native";
import { router } from "expo-router";
import type { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { useAppearance } from "../../state/appearance";
import { useLayout } from "../../state/layout";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { useColors, useTypography } from "../../ui/theme";
import { useOpenProjectMessage } from "../threads/project-message-jump";
import { useDateTime } from "./display";
import { confirmAction } from "./resource";
import { SettingsActions, SettingsGroup } from "./SettingsGroup";
import { SettingsValue } from "./SettingsValue";
import { confirmNoteDeletion, NotePreview } from "./MemoryNoteSheet";
import { noteBodyLimit, NoteBodyField } from "./MemoryNoteFields";
import { evidenceLabel, noteActions, type MemorySuggestion } from "./memory-habits";

export type SuggestionDecision = { kind: "reject" } | { kind: "edit"; body: string } | { kind: "delete" };

type ReviewProps = {
  visible: boolean;
  target: MemorySuggestion;
  outdated: boolean;
  onResolve: (decision: SuggestionDecision) => Promise<void>;
  onConflict: () => void;
  onClose: () => void;
};

function useSuggestionReview({ target, outdated, onResolve, onConflict, onClose }: ReviewProps) {
  const habit = target.kind === "habit" ? target.suggestion : undefined;
  const deletion = target.kind === "note" && target.suggestion.action === "delete";
  const [draft, setDraft] = useState(target.kind === "habit" ? target.suggestion.rule : target.suggestion.proposedBody);
  const [busy, setBusy] = useState<"approve" | "reject">();
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const resolving = useRef(false);
  const stale = conflict || outdated;
  const blocked = stale || Boolean(busy);
  const body = draft.trim();
  const canApprove = !blocked && (deletion || (!!body && (target.kind === "habit" || body.length <= noteBodyLimit)));

  async function resolve(decision: SuggestionDecision) {
    const approve = decision.kind !== "reject";

    if (resolving.current || blocked || (approve && !canApprove)) return;
    resolving.current = true;
    setBusy(approve ? "approve" : "reject");
    setError("");

    try {
      await onResolve(decision);
      onClose();
    } catch (cause) {
      const { code } = ConnectError.from(cause);

      if (code === Code.Aborted || code === Code.FailedPrecondition || code === Code.NotFound) {
        setConflict(true);
        onConflict();
      } else if (code === Code.InvalidArgument && decision.kind === "edit") {
        setError(
          habit
            ? "Could not approve this rule. Use up to 240 characters and try again."
            : "Could not save this note. Check the proposed text and retry.",
        );
      } else if (approve && habit?.suspended) {
        setError("Could not resume this habit. Check the connection and retry.");
      } else {
        setError(`Could not ${approve ? "approve" : "reject"} this suggestion. Check the connection and retry.`);
      }
    } finally {
      resolving.current = false;
      setBusy(undefined);
    }
  }

  function approve() {
    if (target.kind === "note" && target.suggestion.action === "delete") {
      confirmNoteDeletion(target.suggestion.note, () => void resolve({ kind: "delete" }));
    } else {
      void resolve({ kind: "edit", body });
    }
  }

  function reject() {
    if (habit) {
      confirmAction(
        "Reject suggestion",
        "Canopy removes this suggestion and skips the same examples in future checks.",
        () => void resolve({ kind: "reject" }),
      );
    } else {
      void resolve({ kind: "reject" });
    }
  }

  function change(value: string) {
    setDraft(value);
    setError("");
  }

  return { draft, busy, error, blocked, stale, deletion, canApprove, approve, reject, change };
}

export function MemoryHabitReview(props: ReviewProps) {
  const { target, visible, onClose } = props;

  const { draft, busy, error, blocked, stale, deletion, canApprove, approve, reject, change } =
    useSuggestionReview(props);

  const suspended = target.kind === "habit" && target.suggestion.suspended;

  const approvalLabel =
    target.kind === "note" ? (deletion ? "Delete note" : "Apply changes") : suspended ? "Resume habit" : "Approve";

  return (
    <Sheet
      title={target.kind === "note" ? noteActions[target.suggestion.action] : "Review suggestion"}
      visible={visible}
      onClose={onClose}
      footer={
        stale && !busy ? (
          <>
            <Notice error>
              {deletion
                ? "This suggestion no longer applies. Close it to review the latest suggestions."
                : "This suggestion changed or no longer applies. Copy any edits you want to keep before closing."}
            </Notice>
            <Button title="Close" onPress={onClose} />
          </>
        ) : (
          <>
            {error ? <Notice error>{error}</Notice> : null}
            <SettingsActions>
              <Button title="Reject" busy={busy === "reject"} disabled={blocked} onPress={reject} />
              <Button
                title={approvalLabel}
                variant={deletion ? "danger" : "primary"}
                busy={busy === "approve"}
                disabled={!canApprove}
                onPress={approve}
              />
            </SettingsActions>
          </>
        )
      }
    >
      {target.kind === "note" ? (
        <>
          <SettingsValue title="Model’s reason" value={target.suggestion.reason} />
          {!stale && target.suggestion.threadEvidence && (
            <ThreadEvidence
              evidence={target.suggestion.threadEvidence}
              disabled={blocked}
              edited={draft !== target.suggestion.proposedBody}
            />
          )}
          <SettingsGroup title={stale ? "Reviewed note" : "Current note"}>
            <NotePreview note={target.suggestion.note} />
          </SettingsGroup>
          {!deletion &&
            (stale ? (
              <SettingsValue title="Proposed text" value={draft} />
            ) : (
              <NoteBodyField label="Proposed text" value={draft} disabled={blocked} onChange={change} />
            ))}
          {target.suggestion.evidence && (
            <SettingsGroup title="Related note">
              <NotePreview note={target.suggestion.evidence} />
            </SettingsGroup>
          )}
        </>
      ) : (
        <>
          <SettingsGroup>
            <SettingsValue title="Project" value={target.suggestion.projectName} />
            {suspended && <SettingsValue title="Status" value="Suspended" />}
          </SettingsGroup>
          {stale ? (
            <SettingsValue title="Rule" value={draft} />
          ) : (
            <Field
              label="Rule"
              value={draft}
              editable={!blocked}
              multiline
              returnKeyType="default"
              submitBehavior="newline"
              textAlignVertical="top"
              style={{ minHeight: 112 }}
              onChangeText={change}
            />
          )}
          <HabitEvidence suggestion={target.suggestion} disabled={Boolean(busy)} />
        </>
      )}
    </Sheet>
  );
}

const authors = new Map([
  ["owner", "You"],
  ["agent", "Agent"],
  ["subagent", "Subagent"],
]);

function ThreadEvidence({
  evidence,
  disabled,
  edited,
}: {
  evidence: ui.MemoryThreadEvidence;
  disabled: boolean;
  edited: boolean;
}) {
  const date = useDateTime();
  const { threadsEnabled } = useAppearance();
  const { wide } = useLayout();
  // On phones the review sheet follows focus, preserving the draft when the owner goes back.
  const jump = useOpenProjectMessage(() => {});
  const { threadId, turnId, itemId, occurredAt } = evidence;
  const title = evidence.title || "Untitled thread";

  const metadata = [
    authors.get(evidence.author) ?? evidence.author,
    occurredAt && date(occurredAt.seconds),
    evidence.archived ? "Archived thread" : "Not archived",
  ]
    .filter(Boolean)
    .join(" · ");

  function openMessage() {
    const open = () => jump({ threadId, sourceThreadId: threadId, turnId, itemId });

    // Wide layouts replace Settings instead of pushing a new screen onto the stack.
    if (wide && edited) {
      confirmAction(
        "Discard edits",
        "Opening this message discards your edits. The original suggestion stays available.",
        open,
      );
    } else open();
  }

  return (
    <SettingsGroup
      title="Thread message"
      actions={
        threadsEnabled && (
          <Button title="Open message" label={`Open message in “${title}”`} disabled={disabled} onPress={openMessage} />
        )
      }
    >
      <SettingsValue title={title} description={metadata} value={evidence.excerpt} />
      {!threadsEnabled && <Notice>Turn on Threads to open this message.</Notice>}
    </SettingsGroup>
  );
}

function HabitEvidence({ suggestion, disabled }: { suggestion: ui.MemoryHabitSuggestion; disabled: boolean }) {
  const c = useColors();
  const type = useTypography();

  const threads = [
    ...new Map(suggestion.evidence.filter((item) => item.threadId).map((item) => [item.threadId, item])).values(),
  ];

  return (
    <SettingsGroup title={evidenceLabel(suggestion.evidenceCount)}>
      {threads.length ? (
        threads.map((thread) => (
          <Pressable
            key={thread.threadId}
            accessibilityRole="link"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => router.push(`/thread/${thread.threadId}`)}
            style={({ pressed }) => ({
              minHeight: 44,
              alignItems: "center",
              flexDirection: "row",
              gap: 8,
              backgroundColor: pressed ? c.pressed : "transparent",
            })}
          >
            <Text numberOfLines={2} style={[type.chrome, { color: c.accent, flex: 1 }]}>
              {thread.title || "Untitled thread"}
            </Text>
            <Icon name="chevron-right" color={c.faint} />
          </Pressable>
        ))
      ) : (
        <Text style={[type.chrome, { color: c.muted }]}>No source threads available</Text>
      )}
    </SettingsGroup>
  );
}
