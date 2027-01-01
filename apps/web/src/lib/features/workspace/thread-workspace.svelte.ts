import { ModelPanel, provideModelPanel } from "#lib/features/files/model/model-panel.svelte.ts";
import { CreativePanel, provideCreativePanel } from "#lib/features/files/creative/creative-panel.svelte.ts";
import { untrack } from "svelte";
import type { AgentPreviewTarget, AgentTool, ui } from "@canopy/contracts";
import type { PreviewSelection } from "#lib/features/preview/automatic-preview.svelte.ts";
import { provideReportDraft } from "#lib/features/preview/report-draft.ts";
import { FILES_PANEL_WIDTH } from "@canopy/client-state/device-view";
import { useShell } from "#lib/features/navigation/shell.ts";
import type { Workspace, WorkspaceTab } from "@canopy/domain/workspace";
import { fileTab, tabBusy, tabDirty } from "@canopy/domain/workspace-modules";
import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import { provideWorkspace, workspaceStore, workspaceVersion } from "./workspace.svelte.ts";

class PreviewChoice {
  workerId = "";
  fit = $state<"fit" | "actual">("fit");
  target = $state<AgentPreviewTarget>();
  selection = $state<PreviewSelection>();
}

// Scoped to workspace lifetime: clearing the client scope also releases its private targets.
const previewChoices = new WeakMap<Workspace, PreviewChoice>();

export class ThreadWorkspace {
  rem = $state(16);
  /** Files width while its edge is dragged. */
  panelDraft = $state<number>();
  previewWidth = $state(520);
  closing = $state<WorkspaceTab[]>([]);
  #closingView: Workspace | undefined;
  #closingIds: string[] = [];
  #reportWide = $state<boolean>();
  readonly #shell = useShell();

  readonly models = $derived.by(
    () =>
      new ModelPanel(this.threadId(), () => {
        this.view.select("thread");
        this.panelMode = "model";
      }),
  );

  readonly creative = $derived.by(
    () =>
      new CreativePanel(this.threadId(), () => {
        this.view.select("thread");
        this.panelMode = "creative";
      }),
  );

  constructor(readonly threadId: () => string) {
    provideWorkspace(() => this.view);
    provideReportDraft(
      () => {
        this.#reportWide = undefined;

        if (!this.wide && this.panelMode === "preview") this.panelOpen = false;
        this.view.select("thread");
      },
      () => {
        // Switching between the sheet and the dock would destroy the editor mid-gesture on rotation.
        if (this.previewTabActive || this.panelMode !== "preview" || !this.panelOpen) return;
        this.#reportWide = this.wide;

        return () => (this.#reportWide = undefined);
      },
    );
    provideModelPanel(() => this.models);
    provideCreativePanel(() => this.creative);
    $effect(() => {
      const id = threadId();
      const view = untrack(() => workspaceStore.view(id));
      untrack(() => {
        workspaceStore.touch(view);
        this.panelDraft = undefined;
      });

      return () => view.currentFile?.document.cancel();
    });
  }

  bindCheckout(thread: () => ui.Thread | undefined) {
    const workspace = $derived(this.view);
    $effect(() => {
      const current = thread();
      const view = workspace;

      if (current) untrack(() => view.store.bindCheckout(view, current));
    });
  }

  get view() {
    void workspaceVersion();

    return workspaceStore.view(this.threadId());
  }

  get panelOpen(): boolean {
    return this.creative.opened || this.models.opened || this.view.panel.open;
  }
  set panelOpen(open: boolean) {
    if (!open) this.closeViewers();
    this.view.panel.open = open;
    workspaceStore.notify(true);
  }
  get panelMode() {
    if (this.creative.opened) return "creative";

    return this.models.opened ? "model" : this.view.panel.mode;
  }
  set panelMode(mode: "files" | "diff" | "preview" | "model" | "creative") {
    if (mode !== "creative") this.creative.close();

    if (mode !== "model") this.models.close();

    if (mode === "creative") {
      this.creative.command ??= this.creative.latest;
      this.creative.opened = true;
      this.view.panel.open = false;
    } else if (mode === "model") {
      if (!this.models.source && this.models.latest) this.models.present();
      this.models.opened = true;
      this.view.panel.open = false;
    } else {
      this.view.panel.mode = mode;
      this.view.panel.open = true;
    }

    this.panelDraft = undefined;
    workspaceStore.notify(true);
  }
  private closeViewers() {
    this.models.close();
    this.creative.close();
  }
  get previewTool(): AgentTool {
    return this.view.panel.tool;
  }
  set previewTool(tool: AgentTool) {
    this.view.panel.tool = tool;
    workspaceStore.notify(true);
  }
  get previewChoice(): PreviewChoice {
    const view = this.view;
    let choice = previewChoices.get(view);

    if (!choice) {
      choice = new PreviewChoice();
      previewChoices.set(view, choice);
    }

    return choice;
  }

  get previewTabActive(): boolean {
    return this.current?.kind === "module" && this.current.module === "preview";
  }

  get current() {
    return this.view.current;
  }

  get wide() {
    return this.#reportWide ?? this.width >= 46 * this.rem;
  }

  /** Width of the thread and side panel together, at the sidebar's target. */
  get width(): number {
    return this.#shell.workspaceWidth ?? 0;
  }

  /** Target width in which the thread summary can dock. */
  get threadAreaWidth(): number {
    return this.width - (this.filesOpen ? this.panelSize : 0);
  }

  close(id: string): void {
    this.closeTabs([id]);
  }

  closeOthers(id: string): void {
    this.closeTabs(this.view.tabs.filter((tab) => tab.id !== id).map((tab) => tab.id));
  }

  /** Closes every tab without unsaved or pending changes. */
  closeSaved(): void {
    for (const tab of this.view.tabs.filter((tab) => !tabDirty(tab) && !tabBusy(tab))) this.view.close(tab.id);
  }

  /** Files shows as the right column (wide screens only). */
  get filesOpen(): boolean {
    return this.wide && this.panelOpen && !(this.panelMode === "preview" && this.previewTabActive);
  }

  get visualPanel() {
    return this.panelMode === "preview" || this.panelMode === "model" || this.panelMode === "creative";
  }

  get panelMax(): number {
    return Math.min(
      this.visualPanel ? 1100 : FILES_PANEL_WIDTH.max,
      Math.max(this.panelMin, this.width - (this.visualPanel ? 26 : 30) * this.rem),
    );
  }

  get panelMin(): number {
    return this.visualPanel ? 320 : FILES_PANEL_WIDTH.min;
  }
  get panelDefault(): number {
    if (this.panelMode === "creative") return Math.round(this.width * 0.6);

    return this.visualPanel ? 520 : FILES_PANEL_WIDTH.default;
  }

  /** Width of the selected side panel when open, px. */
  get panelSize(): number {
    return Math.min(
      this.panelDraft ??
        (this.creative.opened
          ? (this.creative.width ?? this.panelDefault)
          : this.visualPanel
            ? this.previewWidth
            : devicePreferences.view.filesPanelWidth),
      this.panelMax,
    );
  }

  setPanelWidth(value: number): void {
    if (this.creative.opened) this.creative.width = value;
    else if (this.visualPanel) this.previewWidth = value;
    else devicePreferences.setView({ filesPanelWidth: value });
    this.panelDraft = undefined;
  }

  showPanel(mode: "files" | "diff" | "preview"): void {
    if (mode === "preview" && this.previewTabActive) {
      this.view.select("thread");
      this.panelOpen = true;
      this.panelMode = mode;

      return;
    }

    const same = this.panelMode === mode;
    this.closeViewers();
    this.view.panel = { ...this.view.panel, mode, open: same ? !this.panelOpen : true };
    this.panelDraft = undefined;
    workspaceStore.notify(true);
  }

  openPreviewTab(): void {
    this.view.openModule({ module: "preview", resource: "" });

    if (this.previewTabActive) this.panelOpen = false;
  }

  openPreview(selection: PreviewSelection, workerId: string): void {
    if (this.previewTabActive) this.view.select("thread");
    const choice = this.previewChoice;

    if (selection.target || choice.workerId !== workerId || this.previewTool !== selection.tool)
      choice.target = selection.target;
    choice.workerId = workerId;
    choice.selection = selection;
    this.closeViewers();
    this.view.panel = { open: true, mode: "preview", tool: selection.tool };
    this.panelDraft = undefined;
    workspaceStore.notify(true);
  }

  /** The sidebar's `--sidebar-width`, for the chat column that follows it (layout.css `data-chat-placement`). */
  get sidebarWidth(): string | undefined {
    return this.#shell.sidebar?.cssWidth;
  }

  /** The floating thread summary is open or collapsed to its pill: one choice on this device. */
  toggleSummary(): void {
    devicePreferences.setView({ threadPanelCollapsed: !devicePreferences.view.threadPanelCollapsed });
  }

  private closeTabs(ids: string[]): void {
    const entries = this.view.tabs.filter((tab) => ids.includes(tab.id) && !tabBusy(tab));
    const tabs = entries.filter(fileTab);

    if (tabs.some((tab) => tab.document.dirty)) {
      this.closing = tabs;
      this.#closingView = this.view;
      this.#closingIds = entries.map((entry) => entry.id);
    } else for (const tab of entries) this.view.close(tab.id);
  }

  async confirmClose(save: boolean): Promise<void> {
    for (const tab of this.closing) {
      if (tab.document.dirty) {
        if (save) {
          if (!(await tab.document.save())) return;
        } else tab.document.discard();
      }
    }

    for (const id of this.#closingIds) this.#closingView?.close(id);
    this.#closingIds = [];

    this.closing = [];
  }
}
