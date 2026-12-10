import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { listImportCandidates, scanImport, startImport } from "./api.ts";
import { ImportLibraryState } from "./import-library.svelte.ts";
import { selectable } from "./labels.ts";
import { reusableSuggestionScan } from "./import-suggestion.ts";

export type Period = "7d" | "30d" | "90d" | "all";

const DAYS: Readonly<Record<Period, number>> = { "7d": 7, "30d": 30, "90d": 90, all: 0 };
const PERIODS: readonly Period[] = ["7d", "30d", "90d", "all"];

/** A period chosen in the segmented control (a plain string there). */
export function periodOf(value: string): Period {
  return PERIODS.find((p) => p === value) ?? "30d";
}

const PAGE = 25;

const errorText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

/**
 * Settings → Import (docs/import.md): the scan of one worker, the filters and the selection. The selection is
 * "everything that matches" minus exclusions, or an explicit set: the default picks the last 30 days.
 */
export class ImportState {
  workerId = $state("");
  scan = $state.raw<ui.ScanImportResponse>();
  result = $state.raw<ui.ListImportCandidatesResponse>();
  scanning = $state(false);
  loading = $state(false);
  error = $state("");
  threadsError = $state("");
  hasThreads = $state<boolean>();

  agentClis = $state<string[]>([]);
  period = $state<Period>("30d");
  search = $state("");
  searchDraft = $state("");
  directory = $state("");
  includeSubagents = $state(false);

  /** Every matching thread is selected, except `excluded`; otherwise only `included`. */
  allMatching = $state(true);
  included = $state(new Set<string>());
  excluded = $state(new Set<string>());

  /** continue: threads continue where they can; history: every thread is read-only. */
  mode = $state<"continue" | "history">("continue");
  /** Directory → the owner's choice: `workspace:<id>`, `create_project`, `no_project` or `skip` (else the suggestion). */
  targets = $state(new Map<string, string>());
  starting = $state(false);
  /** Settings and library of the scan. */
  readonly library = new ImportLibraryState();

  #searchTimer: ReturnType<typeof setTimeout> | undefined;
  #listedFilter: ui.ImportCandidateFilter | undefined;
  #request = 0;
  #scanRequest = 0;

  selectWorker(workerId: string): void {
    if (this.workerId === workerId) return;
    this.workerId = workerId;
    this.#scanRequest++;
    this.scanning = false;
    this.starting = false;
    this.error = "";
    this.#clearScan();
  }

  filter(): MessageInitShape<typeof ui.ImportCandidateFilterSchema> {
    const days = DAYS[this.period];

    return {
      agentClis: this.agentClis,
      ...(days > 0 && { since: timestampFromMs(Date.now() - days * 86_400_000) }),
      directory: this.directory,
      search: this.search,
      includeSubagents: this.includeSubagents,
    };
  }

  async runScan({
    source = "manual",
    version,
    directories,
  }: {
    source?: "manual" | "preview" | "cached";
    version?: bigint;
    directories?: MessageInitShape<typeof ui.ImportDirectoryUpdateSchema> | undefined;
  } = {}): Promise<void> {
    if (!this.workerId || this.scanning || this.starting) return;
    const request = ++this.#scanRequest;
    this.scanning = true;
    this.error = "";
    this.#clearScan();

    try {
      let scan = source === "manual" ? undefined : await reusableSuggestionScan(this.workerId, version);

      if (request !== this.#scanRequest || (!scan && source === "cached")) return;
      scan ??= await scanImport(this.workerId, directories);

      if (request === this.#scanRequest) await this.#showScan(scan);
    } catch (error) {
      if (request === this.#scanRequest) this.error = errorText(error, "Could not scan this worker. Scan again.");
    } finally {
      if (request === this.#scanRequest) this.scanning = false;
    }
  }

  #clearScan(): void {
    this.#request++;
    this.scan = undefined;
    this.hasThreads = undefined;
    this.targets = new Map();
    this.threadsError = "";
    this.#listedFilter = undefined;
    this.agentClis = [];
    this.mode = "continue";
    this.period = "30d";
    this.includeSubagents = false;
    clearTimeout(this.#searchTimer);
    this.search = "";
    this.searchDraft = "";
    this.result = undefined;
    this.loading = false;
    this.resetSelection();
    this.library.clear();
  }

  async #showScan(scan: ui.ScanImportResponse): Promise<void> {
    this.scan = scan;

    if (scan.overview.some((o) => o.threads > 0)) this.hasThreads = true;
    await Promise.all([this.load(), this.library.load(scan.scanId)]);
  }

  async load(append = false): Promise<void> {
    const scan = this.scan;

    if (!scan) return;
    const request = ++this.#request;
    this.loading = true;
    this.threadsError = "";
    const filter = (append && this.#listedFilter) || create(ui.ImportCandidateFilterSchema, this.filter());

    try {
      // The overview excludes subagents. Check all ages and sources before hiding the thread filters.
      if (this.hasThreads === undefined) {
        const all = await listImportCandidates({ scanId: scan.scanId, filter: { includeSubagents: true }, limit: 1 });

        if (request !== this.#request) return;
        this.hasThreads = all.total > 0;

        if (!this.hasThreads) {
          this.result = all;

          return;
        }
      }

      const previous = append ? (this.result?.candidates ?? []) : [];

      const result = await listImportCandidates({
        scanId: scan.scanId,
        filter,
        offset: previous.length,
        limit: PAGE,
      });

      if (request === this.#request) {
        this.result =
          previous.length > 0
            ? create(ui.ListImportCandidatesResponseSchema, {
                ...result,
                candidates: [...previous, ...result.candidates],
              })
            : result;
        this.#listedFilter = filter;
      }
    } catch (error) {
      if (request === this.#request) {
        this.result = undefined;
        this.#listedFilter = undefined;
        this.threadsError = errorText(error, "The worker did not return the thread list.");
      }
    } finally {
      if (request === this.#request) this.loading = false;
    }
  }

  setSearch(value: string): void {
    this.searchDraft = value;
    clearTimeout(this.#searchTimer);

    if (value === this.search) return;
    this.#searchTimer = setTimeout(() => {
      this.search = value;
      this.refilter();
    }, 250);
  }

  /** The selection follows new matches unless the owner explicitly cleared the threads. */
  refilter(): void {
    this.result = undefined;

    if (this.allMatching || this.included.size > 0) this.resetSelection();
    void this.load();
  }

  showAllThreads(): void {
    clearTimeout(this.#searchTimer);
    this.search = "";
    this.searchDraft = "";
    this.agentClis = [];
    this.includeSubagents = true;
    this.period = "all";
    this.refilter();
  }

  showMore(): void {
    if (!this.loading) void this.load(true);
  }

  resetSelection(): void {
    this.allMatching = true;
    this.included = new Set();
    this.excluded = new Set();
  }

  isSelected(key: string): boolean {
    return this.allMatching ? !this.excluded.has(key) : this.included.has(key);
  }

  toggle(key: string, selected: boolean): void {
    const set = new Set(this.allMatching ? this.excluded : this.included);

    if (selected === this.allMatching) set.delete(key);
    else set.add(key);

    if (this.allMatching) this.excluded = set;
    else this.included = set;
  }

  /** Selects or clears everything that matches the filters. */
  selectAll(selected: boolean): void {
    this.allMatching = selected;
    this.included = new Set();
    this.excluded = new Set();
  }

  setTarget(directory: string, choice: string): void {
    const next = new Map(this.targets);
    next.set(directory, choice);
    this.targets = next;
  }

  /** Starts the import of the selection; returns the run, or undefined after an error. */
  async start(): Promise<ui.ImportRun | undefined> {
    const scan = this.scan;

    if (!scan || !this.canStart) return undefined;
    this.starting = true;
    this.error = "";

    try {
      const run = await startImport({
        scanId: scan.scanId,
        // No thread chosen: settings only.
        selection:
          this.plannedThreads === 0
            ? { allMatching: false, included: [] }
            : {
                allMatching: this.allMatching,
                ...(this.#listedFilter && { filter: this.#listedFilter }),
                included: [...this.included],
                excluded: [...this.excluded],
              },
        library: this.library.choices(),
        mappings: [...this.targets].flatMap(([directory, choice]) =>
          choice ? [{ directory, target: targetOf(choice) }] : [],
        ),
        mode: this.mode,
        // The separate Add action registers projects. Here only an explicit directory mapping may create one.
        excludedProjectDirectories: scan.projects.map((project) => project.directory),
      });

      if (this.scan === scan) {
        this.selectAll(false);
        await Promise.all([this.load(), this.library.load(scan.scanId)]);
      }

      return run;
    } catch (error) {
      if (this.scan === scan) this.error = errorText(error, "Could not start the import. Try again.");

      return undefined;
    } finally {
      if (this.scan === scan) this.starting = false;
    }
  }

  /** Threads that can be imported now (new ones); the others are listed but not selectable. */
  get selectable(): number {
    return this.result?.importable ?? 0;
  }

  get selectedCount(): number {
    if (!this.result) return 0;

    return this.allMatching ? Math.max(0, this.selectable - this.excluded.size) : this.included.size;
  }

  /** The list is paginated. Avoid quoting a count we cannot verify for skipped directories. */
  get plannedThreads(): number | undefined {
    const result = this.result;
    const count = this.selectedCount;

    if (!result || !count || !result.groups.some((group) => this.targets.get(group.directory) === "skip")) return count;

    if (result.groups.every((group) => this.targets.get(group.directory) === "skip")) return 0;

    const chosen = result.candidates.filter((c) => selectable(c.status) && this.isSelected(c.sourceKey));

    return chosen.length === count ? chosen.filter((c) => this.targets.get(c.cwd) !== "skip").length : undefined;
  }

  get filtering(): boolean {
    return this.loading || this.search !== this.searchDraft;
  }

  get canStart(): boolean {
    return (
      !!this.scan &&
      !this.scanning &&
      !this.filtering &&
      !this.library.loading &&
      !this.starting &&
      (this.plannedThreads !== 0 || this.library.count > 0)
    );
  }
}

function targetOf(choice: string): MessageInitShape<typeof ui.ImportTargetSchema> {
  if (choice.startsWith("workspace:")) return { kind: "workspace", workspaceId: choice.slice("workspace:".length) };

  return { kind: choice };
}
