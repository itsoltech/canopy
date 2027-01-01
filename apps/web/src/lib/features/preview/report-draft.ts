import { create } from "@bufbuild/protobuf";
import { MentionSchema } from "@canopy/contracts";
import { mentionPlaceholder } from "@canopy/domain";
import { getContext, setContext, tick } from "svelte";
import { chipOf } from "#lib/features/attachments/inline-chip.ts";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
import { receiveWindowReports, type DraftReport, type ReportDestination } from "./report-window.ts";

const unavailable = "The draft is unavailable. Open the message editor in this thread and try again.";

/** Append to the model. The editor can be inert under a sheet or a workspace tab, or have a selection. */
function appendReport(draft: WebComposerDraft, report: DraftReport): string | undefined {
  if (draft.text.trimStart().startsWith("!"))
    return "A shell command can’t include an image. Finish the command before adding a report.";

  const notice = draft.files.notice;
  const [file] = draft.files.add([report.file]);

  if (!file) {
    const reason = draft.files.notice ?? "Could not attach the screenshot.";
    draft.files.notice = notice;

    return draft.files.attached.length
      ? `${reason} Review the files in the draft and try again.`
      : `${reason} Try a smaller screenshot.`;
  }

  const chip = chipOf(file);
  const placeholder = mentionPlaceholder(chip);
  const text = `${draft.text}${draft.text ? "\n\n" : ""}${report.text}\n`;
  const mention = create(MentionSchema, { ...chip, start: text.length, end: text.length + placeholder.length });
  draft.text = text + placeholder;
  draft.mentions = [...draft.mentions, mention];
  draft.files.place(draft.mentions);

  return undefined;
}

class ReportDraft {
  #add?: (destination: ReportDestination, report: DraftReport) => string | undefined;

  constructor(
    private readonly reveal: () => void,
    readonly holdPanel: () => (() => void) | undefined,
  ) {}

  add(destination: ReportDestination, report: DraftReport): string | undefined {
    return this.#add ? this.#add(destination, report) : unavailable;
  }

  connect(destination: ReportDestination, editable: () => WebComposerDraft | undefined, focus: () => void) {
    const current = () => {
      const draft = editable();

      if (!draft || draft.locked || draft.retired || draft.local.closed || draft.quoteKey !== destination.threadId)
        return;

      if (webDrafts.ready && webDrafts.scope === destination.scope && draft.local === webDrafts.local) return draft;
    };

    const add = (report: DraftReport) => {
      const draft = current();

      if (!draft) return unavailable;
      const error = appendReport(draft, report);

      if (!error) {
        this.reveal();
        void tick().then(() => {
          if (current() === draft) focus();
        });
      }

      return error;
    };

    const local = (target: ReportDestination, report: DraftReport) =>
      target.threadId === destination.threadId &&
      target.workerId === destination.workerId &&
      target.scope === destination.scope
        ? add(report)
        : unavailable;

    this.#add = local;
    const stop = receiveWindowReports(destination, () => Boolean(current()), add);

    return () => {
      if (this.#add === local) this.#add = undefined;
      stop();
    };
  }
}

const KEY = Symbol("preview-report");

export const provideReportDraft = (reveal: () => void, holdPanel: ReportDraft["holdPanel"]) =>
  setContext(KEY, new ReportDraft(reveal, holdPanel));

export const useReportDraft = () => getContext<ReportDraft | undefined>(KEY);
