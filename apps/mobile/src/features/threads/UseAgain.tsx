import { useMemo, useRef, useState } from "react";
import { View } from "react-native";
import type { ui } from "@canopy/contracts";
import { reusedSchedule } from "@canopy/client-state/discovery/follow-up";
import {
  earlierRequests,
  hasCredentials,
  instructionLimit,
  messageProblem,
  reusableMessage,
  type ReuseTarget,
} from "@canopy/client-state/discovery/reuse-message";
import type { PlanTiming } from "@canopy/client-state/discovery/schedule-plan";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { Checkbox } from "../../ui/Checkbox";
import { toast } from "../../ui/Toast";
import { useDiscovery } from "../explore/actions";
import { ChoiceRow } from "../explore/Examples";
import type { AnswerAccess } from "./AnswerActions";
import { DraftSkill } from "./AnswerSkill";
import { saveTemplate } from "./saved-templates";
import type { ThreadState } from "./ThreadScreen";

const destinations = {
  template: {
    title: "Save as template",
    description: "Keep instructions in Explore Canopy on this device.",
    action: "Save template",
  },
  schedule: { title: "Schedule", description: "Repeat the task in this thread.", action: "Open schedule" },
  bot: { title: "Create a bot", description: "Set standing instructions for a bot.", action: "Open bot setup" },
  automation: {
    title: "Create automation",
    description: "Prepare a paused workflow for this thread.",
    action: "Open workflow",
  },
};

const targets: ReuseTarget[] = ["template", "schedule", "bot", "automation"];

function useDestination(access: AnswerAccess, close: () => void) {
  const discovery = useDiscovery();

  return (target: ReuseTarget, prompt: string) => {
    if (!access.allowed[target] || target === "template" || !prompt || messageProblem(prompt, instructionLimit(target)))
      return;

    close();

    if (target === "bot") discovery.bot(prompt);
    else if (target === "automation") discovery.workflow({ threadId: access.threadId, prompt });
    else {
      const { frequency, weekday, time = "09:00" } = reusedSchedule(prompt, "daily");

      const timing: PlanTiming =
        frequency === "weekly" ? { frequency, time, weekday: weekday ?? "1" } : { frequency, time };

      discovery.schedule({ threadId: access.threadId, prompt, timing, runs: frequency === "weekly" ? 4 : 5 });
    }
  };
}

interface Props {
  state: ThreadState;
  turn: ui.Turn;
  access: AnswerAccess;
  ask: ((focus: string) => void) | undefined;
  close: () => void;
}

export function UseAgain({ state, turn, access, ask, close }: Props) {
  const [target, setTarget] = useState<ReuseTarget | "skill">();
  const [combine, setCombine] = useState(false);
  const open = useDestination(access, close);
  const prompt = reusableMessage(turn);
  const steers = state.snapshot?.steers;
  const turns = state.turns;

  const earlier = useMemo(
    () => (prompt && steers ? earlierRequests({ ownTurns: turns, steers }, turn.id) : []),
    [prompt, turns, steers, turn.id],
  );

  const partial = !!state.snapshot?.historyHasMore;

  function choose(next: ReuseTarget) {
    if (!prompt || !access.allowed[next]) return;

    if (next === "template" || combine || messageProblem(prompt, instructionLimit(next))) setTarget(next);
    else open(next, prompt);
  }

  if (target === "skill") return ask ? <DraftSkill ask={ask} close={close} /> : null;

  if (target && prompt)
    return <ReviewMessage {...{ access, close, combine, earlier, open, partial, prompt, target }} />;

  return (
    <Sheet visible title="Use again" onClose={close}>
      {!!prompt && !!(earlier.length || partial) && (
        <IncludeEarlier count={earlier.length} checked={combine} partial={partial} change={setCombine} />
      )}
      <View>
        {!!prompt &&
          targets.map(
            (key) =>
              access.allowed[key] && (
                <ChoiceRow
                  key={key}
                  title={destinations[key].title}
                  detail={destinations[key].description}
                  onPress={() => choose(key)}
                />
              ),
          )}
        {ask && (
          <ChoiceRow
            title="Save as skill"
            detail="Ask the agent to draft a procedure from the whole thread."
            onPress={() => setTarget("skill")}
          />
        )}
      </View>
    </Sheet>
  );
}

function IncludeEarlier({
  count,
  checked,
  partial,
  change,
}: {
  count: number;
  checked: boolean;
  partial: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <Checkbox
      label="Include earlier messages"
      checked={checked}
      disabled={!count}
      onChange={change}
      description={
        count
          ? `Combine ${(count + 1).toLocaleString()} of your messages up to this reply.${partial ? " Older messages may be missing." : ""}`
          : "Load older messages to check for more."
      }
    />
  );
}

function ReviewMessage({
  access,
  close,
  combine,
  earlier,
  open,
  partial,
  prompt,
  target,
}: {
  access: AnswerAccess;
  close: () => void;
  combine: boolean;
  earlier: readonly string[];
  open: ReturnType<typeof useDestination>;
  partial: boolean;
  prompt: string;
  target: ReuseTarget;
}) {
  // Paging may prepend older turns while this sheet is open. Never add them to a reviewed message.
  const [selected] = useState(earlier);
  const [include, setInclude] = useState(combine);
  const changed = include && selected.some((text, index) => text !== earlier[earlier.length - selected.length + index]);
  const [single, setSingle] = useState(prompt);
  const [combined, setCombined] = useState<string>();
  const [name, setName] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const template = target === "template";
  const text = include ? (combined ?? [...selected, single].join("\n\n")) : single;

  const error = changed
    ? "Earlier messages changed. Reopen Use again."
    : hasCredentials(name)
      ? "Remove credentials from the name."
      : messageProblem(text, instructionLimit(target));

  const ready = !error && text.trim() && (!template || name.trim()) && access.allowed[target];

  function submit() {
    if (!ready || saving.current) return;

    if (!template) return open(target, text.trim());
    saving.current = true;
    setBusy(true);
    setFailed(false);
    void saveTemplate(access.scope, name, text)
      .then(() => {
        close();
        toast("Template saved");
      })
      .catch(() => {
        setFailed(true);
        saving.current = false;
        setBusy(false);
      });
  }

  return (
    <Sheet
      visible
      title={template ? "Save as template" : "Review instructions"}
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <Button title={destinations[target].action} variant="primary" disabled={!ready} busy={busy} onPress={submit} />
      }
    >
      <Notice>{destinations[target].description} Remove private details before continuing.</Notice>
      {template && (
        <Field
          label="Template name"
          value={name}
          maxLength={100}
          onChangeText={setName}
          placeholder="Weekly project update"
          editable={!busy}
        />
      )}
      {!!selected.length && (
        <IncludeEarlier count={selected.length} checked={include} change={setInclude} partial={partial} />
      )}
      <Field
        label={include || target === "bot" ? "Instructions" : "Message"}
        value={text}
        multiline
        editable={!busy}
        submitBehavior="newline"
        returnKeyType="default"
        onChangeText={include ? setCombined : setSingle}
        style={{ minHeight: 144, textAlignVertical: "top" }}
      />
      {!!error && <Notice error>{error}</Notice>}
      {failed && <Notice error>Could not save this template. Free up space on this device and try again.</Notice>}
    </Sheet>
  );
}
