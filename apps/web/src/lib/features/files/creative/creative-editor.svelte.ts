import { untrack } from "svelte";
import type {
  CreativeAction,
  CreativeInspection,
  CreativeJob,
  CreativeLayer,
  CreativeRecipe,
} from "@canopy/domain/creative-preview";
import type { CreativeSession } from "./creative-session.svelte.ts";
import { creativeEdit } from "./edit-api.ts";
import { LayerDraft } from "./layer-draft.svelte.ts";

type Start = Extract<CreativeAction, { kind: "start" }>;

export interface Confirmation {
  inspection: CreativeInspection;
  edit?: Start["edit"];
  occurrences?: number;
  otherDrafts: boolean;
}

const unavailable = "Canopy could not read the project. Reopen the preview.";

export class CreativeEditor {
  draft = $state.raw<LayerDraft>();
  notice = $state("");
  error = $state("");
  loading = $state(false);
  preparing = $state(false);
  starting = $state(false);
  cancelling = $state(false);
  job = $state.raw<CreativeJob>();
  confirmation = $state.raw<Confirmation>();
  #pending = new Map<number, LayerDraft>();
  #version = "";
  #lifetime = new AbortController();
  #poll?: ReturnType<typeof setTimeout>;
  #check?: AbortController;

  constructor(readonly session: CreativeSession) {}

  get archive() {
    return !!this.session.newer || /\/creative-[a-f0-9]{32}\.creative\.json$/i.test(this.session.target.path);
  }

  get running() {
    return this.starting || this.job?.state === "rendering";
  }

  get busy() {
    return this.running || this.preparing || this.session.pending;
  }

  connect() {
    const controller = new AbortController();
    this.#lifetime = controller;

    return () => {
      controller.abort();
      this.#check?.abort();
      clearTimeout(this.#poll);
    };
  }

  watch() {
    const current = this.session.render;
    const archive = this.archive;
    const layer = this.session.selection?.layer;
    const running = this.running;
    const opening = this.session.pending;

    return untrack(() => {
      const previous = this.draft;

      if (previous?.dirty && previous.inspection.revision === current?.preview.revision)
        this.#pending.set(previous.row, previous);

      if (this.#version !== current?.preview.revision) {
        this.#pending.clear();
        this.#version = current?.preview.revision ?? "";
      }

      this.draft = undefined;
      this.notice = "";
      this.loading = false;
      this.confirmation = undefined;

      if (!current || running || opening || !layer) return;

      if (archive) {
        this.notice = "Open the latest version to edit layers.";

        return;
      }

      const row = this.session.sourceRow(layer);

      if (row === undefined) return;
      const saved = this.#pending.get(row);

      if (saved && saved.layer === layer) {
        this.draft = saved;
        this.#pending.delete(row);

        return;
      }

      const controller = new AbortController();
      void this.inspect(layer, row, current.preview.revision, controller.signal);

      return () => controller.abort();
    });
  }

  private async inspect(layer: CreativeLayer, row: number, revision: string, signal: AbortSignal) {
    this.loading = true;

    try {
      const data = await creativeEdit(this.session.target, { kind: "inspect", revision, row }, signal);

      if (signal.aborted || data.kind !== "inspection") return;
      const draft = new LayerDraft(layer, row, data);

      if (!data.recipe) this.notice = "This preview has no source links. Render it again to look for editable layers.";
      else if (!draft.target)
        this.notice = "No editable values found. Select a text layer or a sequence with fixed timing.";
      else this.draft = draft;
    } catch (error) {
      if (!signal.aborted) this.notice = error instanceof Error ? error.message : unavailable;
    } finally {
      if (!signal.aborted) this.loading = false;
    }
  }

  review() {
    const draft = this.draft;

    if (!draft?.target || this.busy || !draft.dirty || !draft.changes) return;
    const { role, path, sha256, offset, occurrences } = draft.target;
    this.confirmation = {
      inspection: draft.inspection,
      edit: { row: draft.row, role, path, sha256, offset, changes: draft.changes },
      occurrences,
      otherDrafts: this.#pending.size > 0,
    };
  }

  async prepare() {
    const current = this.session.render;

    if (!current || this.busy || this.archive) return;
    this.error = "";
    this.preparing = true;
    const { signal } = this.#lifetime;

    try {
      const data = await creativeEdit(
        this.session.target,
        { kind: "inspect", revision: current.preview.revision },
        signal,
      );

      if (!signal.aborted && this.session.render === current && data.kind === "inspection")
        this.confirmation = { inspection: data, otherDrafts: this.#pending.size > 0 || !!this.draft?.dirty };
    } catch (error) {
      if (!signal.aborted) this.error = error instanceof Error ? error.message : unavailable;
    } finally {
      this.preparing = false;
    }
  }

  async start(request: Confirmation, recipe: CreativeRecipe) {
    const {
      inspection: { rootIdentity, revision },
      edit,
    } = request;

    if (
      this.busy ||
      this.archive ||
      request !== this.confirmation ||
      revision !== this.session.render?.preview.revision
    )
      return;
    this.confirmation = undefined;
    this.error = "";
    this.starting = true;
    this.job = undefined;
    const { signal } = this.#lifetime;

    try {
      const data = await creativeEdit(
        this.session.target,
        { kind: "start", revision, rootIdentity, recipe, trusted: true, ...(edit && { edit }) },
        signal,
      );

      if (!signal.aborted && data.kind === "job") this.receive(data);
    } catch (error) {
      if (!signal.aborted) this.error = error instanceof Error ? error.message : unavailable;
    } finally {
      this.starting = false;
    }
  }

  private receive(job: CreativeJob) {
    this.job = job;

    if (job.changed) this.#pending.clear();

    if (job.state === "rendering") {
      this.#poll = setTimeout(() => void this.check(), 1000);
    } else if (job.state === "ready") {
      this.#pending.clear();
      void this.session.open({ path: this.session.target.path });
    } else {
      const selected = this.session.selection;

      if (job.changed && selected?.layer) this.session.selection = { from: selected.from, to: selected.to };
      this.error = [
        job.changed && "Source saved.",
        job.message ?? "The render stopped.",
        "The previous video is still available.",
      ]
        .filter(Boolean)
        .join(" ");
    }
  }

  reload() {
    this.error = "";
    clearTimeout(this.#poll);
    this.#check?.abort();
    this.job = undefined;
    this.#pending.clear();
    this.draft = undefined;
    void this.session.open({ path: this.session.target.path });
  }

  async check(cancel = false) {
    const job = this.job;

    if (!job || job.state !== "rendering" || this.#lifetime.signal.aborted) return;
    clearTimeout(this.#poll);
    this.#check?.abort();
    const controller = new AbortController();
    this.#check = controller;
    const { signal } = controller;
    this.error = "";
    this.cancelling = cancel;

    try {
      const data = await creativeEdit(this.session.target, { kind: cancel ? "cancel" : "status", id: job.id }, signal);

      if (!signal.aborted && data.kind === "job") this.receive(data);
    } catch (error) {
      if (!signal.aborted) this.error = error instanceof Error ? error.message : unavailable;
    } finally {
      if (!signal.aborted) this.cancelling = false;
    }
  }
}
