import { ItemStatus, type Item, type ui } from "@canopy/contracts";
import type { ResearchRun } from "@canopy/domain/autoresearch";
import { basename } from "@canopy/domain/humanize";
import { busLook, describeTool, type ToolBody } from "@canopy/domain/tools";

export type ResearchRole = "researcher" | "implementer" | "reviewer";

export interface ResearchSpeaker {
  role: ResearchRole;
  label: string;
  threadId: string;
  model: string;
}

export interface ResearchLine {
  key: string;
  turnId: string;
  kind: "message" | "action" | "turn";
  title: string;
  text: string;
  state: "working" | "done" | "failed";
  truncated: boolean;
}

function phaseLabel({ config, implementing, phase, status }: ResearchRun) {
  if (status !== "running")
    return { paused: "Run paused", stopped: "Run stopped", failed: "Run failed", completed: "Run completed" }[status];

  if (config.scenarioPath) return "Running the scenario";

  if (implementing) return "Implementing the proposal";

  return {
    baseline: "Measuring the baseline",
    research: config.mode === "measure" ? "Preparing a proposal" : "Checking web sources",
    review: "Reviewing the evidence",
    measure: "Measuring trials",
    report: "Writing the report",
  }[phase];
}

export function researchActivity(run: ResearchRun) {
  const { config, phase } = run;
  const agents: ResearchSpeaker[] = [];

  function add(role: ResearchRole, label: string, threadId: string, model = "") {
    const assignment = config.assignments?.find((item) => item.role === role);
    agents.push({ role, label, threadId, model: assignment?.model || model || config.model });
  }

  if (!config.scenarioPath) {
    add("researcher", "Researcher", run.threadId);

    if (config.mode === "sources") add("reviewer", "Reviewer", run.reviewThreadId, config.reviewerModel);
    else if (config.directed) add("implementer", "Implementer", run.implementerThreadId ?? "", config.implementerModel);
  }

  const preferred: ResearchRole =
    phase === "review"
      ? "reviewer"
      : run.implementing || (phase === "measure" && run.implementerThreadId)
        ? "implementer"
        : "researcher";

  const active =
    run.status === "running" && !config.scenarioPath && phase !== "measure" && phase !== "baseline"
      ? preferred
      : undefined;

  return { agents, preferred, active, status: phaseLabel(run) };
}

type Entry = Pick<ui.TimelineItem, "item" | "turnId" | "inherited" | "firstSeq"> & {
  contentRef?: ui.ThreadSyncContent | undefined;
};

function heading(turn: ui.Turn) {
  if (/^Final research report\nCompleted rounds · \d+$/m.test(turn.inputText)) return "Final report";
  const round = /^Round (\d{1,10}) (?:of \d+|\(no round limit\))$/m.exec(turn.inputText);

  return round ? "Round " + Number(round[1]).toLocaleString() : "Turn " + turn.ordinal;
}

function turnState(turn: ui.Turn): ResearchLine["state"] {
  if (turn.status === "running" || turn.status === "queued") return "working";

  return turn.status === "completed" ? "done" : "failed";
}

function itemState({ status, content }: Item, turn: ResearchLine["state"]): ResearchLine["state"] {
  if (status === ItemStatus.INTERRUPTED || status === ItemStatus.DECLINED || status === ItemStatus.FAILED)
    return "failed";

  if ((content.case === "agentBusCall" || content.case === "toolCall") && content.value.isError) return "failed";

  if (content.case === "commandExecution" && content.value.exitCode) return "failed";

  return status === ItemStatus.IN_PROGRESS ? turn : "done";
}

// Only these built-ins have a subject limited to a filename or an explicit web query.
// Other tools can put a command, script, arbitrary argument or URL in their subject.
const withSubject = new Set(["Read", "Write", "Edit", "NotebookEdit", "MultiEdit", "WebSearch", "web_search"]);

const toolLabels: Partial<Record<ToolBody, string>> = {
  shell: "Command",
  edit: "File edit",
  patch: "File changes",
  read: "File read",
  search: "Text search",
  files: "File search",
  fetch: "Page request",
  "web-search": "Web search",
};

function actionTitle(item: Item, running: boolean): [string, string] | undefined {
  const { content } = item;

  switch (content.case) {
    case "webSearch":
      return [running ? "Searching the web" : "Web search", content.value.query];
    case "commandExecution": {
      const code = content.value.exitCode;

      return [running ? "Running a command" : "Command", code === undefined ? "" : "Exit code " + code];
    }

    case "fileChange": {
      const files = content.value.changes;

      return [
        running ? "Editing files" : "File changes",
        files.length === 1 ? basename(files[0]!.path) : files.length + " files",
      ];
    }

    case "toolCall": {
      const { name, server, isError } = content.value;
      const showSubject = !server && withSubject.has(name);
      const inputJson = showSubject ? content.value.inputJson : "{}";
      const tool = describeTool({ name, server, inputJson, output: "", running, isError });

      if (showSubject && tool.subject) return [tool.title, tool.subject];

      return [toolLabels[tool.body] ?? tool.title, ""];
    }

    case "agentBusCall":
      return [busLook(content.value.toolName, {}, running, content.value.isError).title, ""];
    case "plan":
    case "todoList": {
      const tasks = content.case === "plan" ? content.value.steps : content.value.items;

      return ["Work plan", tasks.find((task) => task.status === "in_progress")?.text ?? ""];
    }

    case "subagent":
      return ["Subagent", content.value.description];
    case "backgroundTask":
      return ["Background task", content.value.description];
    case "advisorConsultation":
      return [running ? "Consulting the advisor" : "Advisor consultation", ""];
    case "interactionPrompt":
      return [running ? "Waiting for input" : "Input request", ""];
    default:
      return undefined;
  }
}

// A message can arrive mid-fence or mid-object. Leave code and structured payloads in the full thread.
function excerpt(text: string, limit: number) {
  const boundary = text
    .slice(0, limit)
    .search(/^[ \t]*(?:`{3,}|~{3,})|\{\s*(?:"|\}|$)|\[\s*(?:[[{"]|\]|(?:true|false|null|-?\d+(?:\.\d+)?)\s*,)/m);

  const end = boundary < 0 ? limit : boundary;

  return { text: text.slice(0, end).trim(), truncated: text.length > end };
}

function itemLine(entry: Entry, item: Item, turn: ResearchLine["state"]): ResearchLine | undefined {
  const { turnId } = entry;
  const key = turnId + "/" + entry.firstSeq + "/" + item.itemId;
  const state = itemState(item, turn);
  const { content } = item;

  if (content.case === "agentMessage") {
    const { phase, text } = content.value;
    const title = phase === "commentary" || phase === "partial_answer" ? "Update" : "Reply";
    const preview = excerpt(text, 4000);

    if (!preview.text && !preview.truncated && !entry.contentRef && state !== "working") return;

    return {
      key,
      turnId,
      state,
      kind: "message",
      title,
      text: preview.text,
      truncated: preview.truncated || !!entry.contentRef,
    };
  }

  const action = actionTitle(item, state === "working");

  if (!action) return;
  const title = excerpt(action[0], 100).text || "Tool call";
  const detail = excerpt(action[1], 180);

  return { key, turnId, state, kind: "action", title, ...detail };
}

/** A read-only tail of one agent's thread. Never render prompts, reasoning, tool payloads or inherited history. */
export function researchLines(turns: readonly ui.Turn[], entries: readonly Entry[]): readonly ResearchLine[] {
  const groups = new Map<string, { heading: ResearchLine; lines: ResearchLine[] }>();

  for (let i = turns.length - 1; i >= 0 && groups.size < 5; i--) {
    const turn = turns[i]!;

    if (turn.inherited || turn.rewindId) continue;
    groups.set(turn.id, {
      heading: {
        key: turn.id,
        turnId: turn.id,
        kind: "turn",
        title: heading(turn),
        text: "",
        state: turnState(turn),
        truncated: false,
      },
      lines: [],
    });
  }

  const seen = new Set<string>();

  for (let i = entries.length - 1; i >= 0 && seen.size < 60; i--) {
    const entry = entries[i]!;
    const group = groups.get(entry.turnId);

    if (!group || !entry.item || entry.inherited || entry.item.parentItemId) continue;
    const line = itemLine(entry, entry.item, group.heading.state);

    if (!line || seen.has(line.key)) continue;
    seen.add(line.key);
    group.lines.push(line);
  }

  return Array.from(groups.values())
    .reverse()
    .flatMap(({ heading, lines }, index) =>
      lines.length || index === groups.size - 1 ? [heading, ...lines.reverse()] : [],
    );
}

export function researchTranscript(snapshot: ui.ThreadSnapshot | undefined): readonly ResearchLine[] {
  return snapshot ? researchLines(snapshot.turns, snapshot.items) : [];
}
