import { type PermissionMode, Provider } from "@canopy/contracts";
import {
  maxResearchRounds,
  researchTextLimit,
  validResearchPath,
  type ResearchConfig,
  type ResearchSummary,
} from "@canopy/domain/autoresearch";
import {
  applyFleet,
  applyPlanValues,
  fleetFields,
  planValues,
  readFleet,
  researchThreadMode,
} from "@canopy/ui/autoresearch-plans";
import { modelOption, modelOptions, type ModelOption } from "#lib/features/models/catalog.ts";
import { profileIdValue, providerKeyOf } from "#lib/features/threads/providers.ts";
import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
import { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";
import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { supportsPools } from "#lib/features/workers/pools/pools.ts";
import { poolSnapshot } from "#lib/features/workers/pools/snapshot.svelte.ts";
import type { ResearchApi } from "./api.ts";

function integer(value: number, min: number, max: number) {
  if (!Number.isInteger(value) || value < min || value > max)
    return `Enter a whole number from ${min.toLocaleString()} to ${max.toLocaleString()}.`;
}

function metricName(value: string) {
  if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(value))
    return "Start with a letter. Use letters, digits, periods, underscores or hyphens.";
}

export type Method = ResearchConfig["mode"] | "scenario";

interface RunDraft {
  config?: ResearchConfig;
  issue?: string;
}

export class RunSetup {
  constructor(
    private readonly history: () => readonly ResearchSummary[],
    private readonly api: ResearchApi,
  ) {}

  readonly gateway = useGatewayCapabilities();
  readonly overview = useOverview();
  readonly catalog = useModelCatalog();
  readonly defaults = useSettings();
  mode = $state<Method>("sources");
  strategy = $state<NonNullable<ResearchConfig["strategy"]>>("auto");
  directed = $state(false);
  advanced = $state(planValues());
  fleet = $state(fleetFields());
  branch = $state.raw<{ id: string; index: number; revision: string }>();
  scenarioPath = $state("");
  question = $state("");
  rounds = $state(3);
  unlimited = $state(false);
  maxMinutes = $state<number | null>(null);
  budgetUsd = $state<number | null>(null);
  target = $state<number | null>(null);
  patience = $state<number | null>(null);
  stopOnExhaustion = $state(false);
  projectId = $state("");
  workspaceId = $state("");
  selected = $state.raw<ModelOption>();
  permissionOverride = $state<PermissionMode>();
  evaluator = $state("");
  metric = $state("");
  direction = $state<ResearchConfig["direction"]>("min");
  seed = $state(42);
  timeoutSeconds = $state(120);
  guard = $state(false);
  guardMetric = $state("");
  guardDirection = $state<ResearchConfig["guardDirection"]>("max");
  guardLimit = $state(0);
  shareCache = $state(false);
  cacheFromRunId = $state("");
  submitted = $state(false);

  readonly measured = $derived(this.mode === "measure");
  readonly scenario = $derived(this.mode === "scenario");
  readonly placement = $derived(JSON.stringify([this.projectId, this.workspaceId, this.selected?.key]));
  readonly caches = $derived.by(() =>
    this.history().filter(
      (run) =>
        run.cacheBytes > 0 &&
        run.revision &&
        run.config.projectId === this.projectId &&
        run.config.containerImage === this.draft.config?.containerImage &&
        JSON.stringify(run.config.evaluatorArgs ?? []) === JSON.stringify(this.draft.config?.evaluatorArgs ?? []) &&
        run.config.evaluator === this.evaluator.trim() &&
        run.config.seed === this.seed,
    ),
  );
  readonly saved = $derived(this.caches.find((run) => run.id === this.cacheFromRunId));
  readonly original = $derived.by(() => this.branch && this.api.source(this.branch.id));
  readonly savedInputs = $derived(this.fleet.reuse.map((ref) => ({ ref, source: this.api.source(ref.runId) })));
  readonly sourceIssue = $derived.by(() => {
    if (this.measured && this.original?.available === false)
      return "The original run is unavailable. Use the default baseline.";

    if (this.distributed && this.savedInputs.some(({ source }) => source.available === false))
      return "Some saved inputs are unavailable. Remove them or choose another run.";
  });

  // Losing a selected cache also changes the commit. A history refresh must never silently switch to HEAD.
  readonly cacheIssue = $derived(
    this.measured && this.shareCache && this.cacheFromRunId && !this.saved
      ? "This cache no longer matches an available run. Choose another cache or start empty."
      : undefined,
  );
  readonly projects = $derived(
    this.overview.ownProjects.filter((p) => !p.archivedAt && (this.mode === "sources" || p.kind === "project")),
  );
  readonly project = $derived(this.projects.find((p) => p.id === this.projectId));
  readonly scratch = $derived(this.project?.kind === "scratch");
  readonly places = $derived(
    (this.project?.workspaces ?? []).flatMap((workspace) => {
      const worker = this.overview.ownWorkers.find(
        (item) => item.id === workspace.workerId && item.owned && !item.revokedAt,
      );

      return worker && workspace.projectId === this.projectId ? [{ worker, workspace }] : [];
    }),
  );
  readonly place = $derived(this.places.find((item) => item.workspace.id === this.workspaceId));
  readonly worker = $derived(this.place?.worker);
  readonly provider = $derived(this.selected && Provider[this.selected.provider]);
  readonly permissionMode = $derived(
    researchThreadMode(
      this.defaults.threadDefaults,
      this.defaults.projectDefaults(this.projectId),
      this.provider,
      this.worker?.os,
      this.permissionOverride,
    ),
  );
  readonly extraPlaces = $derived(this.places.filter(({ worker }) => worker.id !== this.worker?.id));
  readonly extras = $derived(
    this.fleet.workspaceIds.map((id) => this.extraPlaces.find(({ workspace }) => workspace.id === id)),
  );
  readonly onDemand = $derived(
    !this.scenario && this.project?.kind === "project" && supportsPools(this.gateway?.methods),
  );
  readonly distributed = $derived(this.measured && this.fleet.enabled);
  readonly pools = poolSnapshot(() => this.distributed && this.onDemand);
  readonly availablePools = $derived(
    this.pools.value?.pools.filter(
      (pool) => pool.policy?.enabled && (!pool.projectIds.length || pool.projectIds.includes(this.projectId)),
    ) ?? [],
  );
  readonly pool = $derived(this.availablePools.find((pool) => pool.id === this.fleet.poolId));
  readonly workerCount = $derived(1 + this.extras.length + (this.fleet.poolId ? Number(this.fleet.count) : 0));

  readonly git = new WorkspaceDraft(() => {
    if (!this.place || this.scratch) return;

    return {
      scope: this.gateway?.clientPreferencesScope ?? "",
      workspace: this.place.workspace,
      ready: this.place.worker.online && this.place.worker.worktrees,
      unsupported: !this.place.worker.worktrees,
      search: "",
      worktreeId: null,
    };
  });

  readonly models = $derived(this.worker && this.catalog.of(this.worker.id));
  readonly options = $derived(
    modelOptions({
      worker: this.worker,
      catalog: this.models,
      threads: this.overview.threads.values(),
    }),
  );

  chooseProject(id: string) {
    if (this.projectId && this.projectId !== id) this.fleet = { ...fleetFields(), autoAgents: this.fleet.autoAgents };
    this.projectId = id;
    const only = this.places.length === 1 ? this.places[0] : undefined;
    this.chooseWorkspace(only?.worker.online ? only.workspace.id : "");
  }

  chooseWorkspace(id: string) {
    this.workspaceId = id;

    if (this.worker) {
      this.fleet.workspaceIds = this.fleet.workspaceIds.filter(
        (extra) =>
          !this.places.some(({ workspace, worker }) => workspace.id === extra && worker.id === this.worker?.id),
      );
      this.limitParallelism();
    }

    this.selected = undefined;
    this.permissionOverride = undefined;
    this.cacheFromRunId = "";
  }

  limitParallelism() {
    const min = this.fleet.poolId ? Number(this.fleet.count) : 1;
    this.fleet.parallelism = String(Math.max(min, Math.min(this.workerCount, Number(this.fleet.parallelism))));
  }

  chooseMethod(mode: Method) {
    if (mode === this.mode || this.branch) return;

    if (mode !== "sources" && this.scratch) this.chooseProject("");
    this.mode = mode;
    this.submitted = false;
    this.cacheFromRunId = "";
  }

  // Rebuild every editable value. Validation and permissions never travel with a saved setup.
  restore(config: ResearchConfig, revision = "") {
    this.submitted = false;
    this.mode = config.scenarioPath !== undefined ? "scenario" : config.mode;
    this.scenarioPath = config.scenarioPath ?? "";
    this.projectId = config.projectId;
    this.workspaceId = config.workspaceId;
    const key = providerKeyOf(config.provider);
    const profile = profileIdValue(config.profileId);
    const option = this.options.find((o) => o.provider === key && o.profileId === profile && o.model === config.model);
    this.selected =
      option ?? (key && config.model ? modelOption(key, profile, profile, config.model, this.models) : undefined);
    this.branch =
      config.fromRunId && config.fromIndex !== undefined
        ? { id: config.fromRunId, index: config.fromIndex, revision }
        : undefined;
    this.question = config.question;
    this.rounds = this.scenario ? 3 : config.rounds || 3;
    this.unlimited = !config.rounds && !this.scenario;
    this.maxMinutes = config.maxMinutes ?? null;
    this.budgetUsd = config.budgetUsd ?? null;
    this.target = config.target ?? null;
    this.patience = config.patience ?? null;
    this.stopOnExhaustion = !!config.stopOnExhaustion;
    this.evaluator = config.evaluator;
    this.metric = this.scenario ? "" : config.metric;
    this.direction = config.direction;
    this.seed = config.seed;
    this.timeoutSeconds = config.timeoutSeconds;
    this.guard = !!config.guardMetric;
    this.guardMetric = config.guardMetric;
    this.guardDirection = config.guardDirection;
    this.guardLimit = config.guardLimit;
    this.shareCache = !this.branch && config.shareCache;
    this.cacheFromRunId = this.shareCache ? config.cacheFromRunId : "";
    this.strategy = config.strategy ?? "auto";
    this.directed = !!config.directed;
    this.advanced = planValues(config);
    this.fleet = readFleet(config);
  }

  get fleetIssue() {
    if (!this.distributed) return;

    if (this.extras.some((place) => !place)) return "Remove unavailable workspaces or choose another primary worker.";

    if (this.extras.some((place) => !place?.worker.online || !place.worker.fullAccess))
      return "Choose online workers with Full access or remove unavailable workers.";

    const leased = this.pools.value?.leases.some((lease) => lease.workerId === this.worker?.id);

    if (leased && (this.fleet.dataPaths.trim() || this.fleet.outputPaths.trim() || this.fleet.reuse.length))
      return "Choose a permanent primary worker to save or reuse files.";

    if (!this.fleet.poolId) return;

    if (!this.onDemand || this.pools.error || (this.pools.value && !this.pool))
      return "This worker pool is unavailable. Choose another pool or remove it.";

    if (!this.worker?.workspaceCopy || leased) return "Choose a permanent primary worker that can copy the workspace.";

    if (this.pool?.policy && Number(this.fleet.count) > this.pool.policy.maxRunning)
      return "The worker count exceeds the pool limit. Choose fewer workers or another pool.";
  }

  get workerIssue() {
    if (!this.worker) return;

    if (!this.worker.online) return "This worker is offline. Reconnect it or choose another worker.";

    if (!this.scratch && !this.worker.worktrees) return "Choose a worker that supports Git worktrees.";

    if (this.git.refs?.refs && !this.git.refs.refs.isRepo) return "Choose a workspace that uses Git.";
  }

  get modelIssue() {
    if (!this.worker || this.workerIssue) return;

    if (!this.options.length) return "No agents available. Check the worker’s providers in Settings → Workers.";
    const selected = this.selected;

    if (selected && !selected.model) return "Choose a specific model for this run.";

    if (
      selected &&
      !this.options.some((option) => option.provider === selected.provider && option.profileId === selected.profileId)
    )
      return "This agent is unavailable. Choose another model.";
  }

  readonly questionIssue = $derived(
    this.question.length > researchTextLimit
      ? `Shorten the question to ${researchTextLimit.toLocaleString()} characters.`
      : undefined,
  );
  readonly instructionIssue = $derived(
    !this.scenario && this.advanced.instructions.length > researchTextLimit
      ? `Shorten the research instructions to ${researchTextLimit.toLocaleString()} characters.`
      : undefined,
  );

  readonly limitErrors = $derived({
    rounds: this.scenario || this.unlimited ? undefined : integer(this.rounds, 1, maxResearchRounds),
    maxMinutes:
      !this.scenario && this.maxMinutes != null && (!Number.isFinite(this.maxMinutes) || this.maxMinutes <= 0)
        ? "Enter a time above 0."
        : undefined,
    budgetUsd:
      !this.scenario && this.budgetUsd != null && (!Number.isFinite(this.budgetUsd) || this.budgetUsd <= 0)
        ? "Enter a budget above 0."
        : undefined,
    target: this.measured && this.target != null && !Number.isFinite(this.target) ? "Enter a number." : undefined,
    patience: this.measured && this.patience != null ? integer(this.patience, 1, maxResearchRounds) : undefined,
  });
  readonly invalidLimits = $derived(Object.values(this.limitErrors).some(Boolean));

  get errors() {
    if (!this.submitted) return { question: this.questionIssue, instructions: this.instructionIssue };
    const script = /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.(?:py|js|ts)$/;
    const guard = this.measured && this.guard;

    return {
      question: this.question.trim() ? this.questionIssue : "Enter a research question.",
      instructions: this.instructionIssue,
      scenarioPath:
        this.scenario &&
        (!validResearchPath(this.scenarioPath.trim()) || !this.scenarioPath.trim().toLowerCase().endsWith(".json"))
          ? "Enter a relative path to a .json file in the workspace."
          : undefined,
      project: this.project ? undefined : "Choose a project.",
      worker: this.place ? undefined : "Choose a worker.",
      model: this.selected ? undefined : "Choose an agent and model.",
      evaluator:
        this.measured && !script.test(this.evaluator.trim())
          ? "Enter a .py, .js or .ts path without spaces. Start each name with a letter, digit or underscore."
          : undefined,
      metric: this.measured ? metricName(this.metric.trim()) : undefined,
      seed: this.measured ? integer(this.seed, 0, 2147483647) : undefined,
      timeout: this.measured ? integer(this.timeoutSeconds, 5, 1800) : undefined,
      guardMetric: guard ? metricName(this.guardMetric.trim()) : undefined,
      guardLimit: guard && !Number.isFinite(this.guardLimit) ? "Enter a number." : undefined,
    };
  }

  readonly accessIssue = $derived(
    this.mode !== "sources" && this.worker && !this.worker.fullAccess
      ? "Choose a worker that allows Full access to validate this setup."
      : undefined,
  );
  readonly ready = $derived(!!this.place && !!this.selected && !this.workerIssue && !this.modelIssue);

  // A new draft object invalidates the preview even if an edit is later undone.
  readonly draft = $derived.by((): RunDraft => {
    if (this.questionIssue || this.instructionIssue) return {};
    const option = this.selected;

    if (!option) return {};
    const base = this.settings(option);

    try {
      return { config: this.scenario ? base : applyFleet(applyPlanValues(base, this.advanced), this.fleet) };
    } catch (cause) {
      return {
        issue:
          cause instanceof Error && !/\bjson\b|[{}]/i.test(cause.message)
            ? cause.message
            : "Check the advanced options and try again.",
      };
    }
  });

  submit(): ResearchConfig | undefined {
    this.submitted = true;

    if (!this.ready || this.cacheIssue || this.sourceIssue || this.fleetIssue) return;

    if (this.invalidLimits || Object.values(this.errors).some(Boolean)) return;

    return this.draft.config;
  }

  private settings(option: ModelOption): ResearchConfig {
    const guard = this.measured && this.guard;
    const shareCache = this.measured && !this.branch && this.shareCache;

    return {
      mode: this.mode === "scenario" ? "measure" : this.mode,
      question: this.question.trim(),
      projectId: this.projectId,
      workspaceId: this.workspaceId,
      provider: Provider[option.provider],
      profileId: option.profileId || "native",
      model: option.model,
      rounds: this.scenario || this.unlimited ? 0 : this.rounds,
      ...(this.scenario ? { scenarioPath: this.scenarioPath.trim() } : { strategy: this.strategy }),
      ...(this.measured && this.directed && { directed: true }),
      ...(this.measured && this.branch && { fromRunId: this.branch.id, fromIndex: this.branch.index }),
      ...(!this.scenario && this.maxMinutes != null && { maxMinutes: this.maxMinutes }),
      ...(!this.scenario && this.budgetUsd != null && { budgetUsd: this.budgetUsd }),
      ...(this.measured && this.target != null && { target: this.target }),
      ...(this.measured && this.patience != null && { patience: this.patience }),
      ...(!this.scenario && this.stopOnExhaustion && { stopOnExhaustion: true }),
      evaluator: this.measured ? this.evaluator.trim() : "",
      metric: this.measured ? this.metric.trim() : "",
      direction: this.measured ? this.direction : "min",
      seed: this.measured ? this.seed : 0,
      timeoutSeconds: this.measured ? this.timeoutSeconds : 120,
      shareCache,
      cacheFromRunId: shareCache ? this.cacheFromRunId : "",
      guardMetric: guard ? this.guardMetric.trim() : "",
      guardDirection: guard ? this.guardDirection : "max",
      guardLimit: guard ? this.guardLimit : 0,
    };
  }
}
