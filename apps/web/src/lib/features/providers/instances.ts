import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import { envListProblems, type ProfileKind } from "@canopy/domain";
import { providerKeyOf, type ProviderKey } from "#lib/features/threads/providers.ts";
import { argumentRows, type ArgumentRow } from "@canopy/ui/acp-agent";
import { harnessName } from "@canopy/domain/provider-instances";
import { configurationDraftOf, configurationInput, type UserConfigurationDraft } from "./user-configuration.ts";

export {
  harnessName,
  instanceName,
  kindLabel,
  statusAcross,
  statusOn,
  versionsOf,
  type InstanceStatus,
} from "@canopy/domain/provider-instances";

export { listInstances, providerCall } from "./provider-calls.ts";

/**
 * Global provider instances in the settings (docs/worker-config.md, section 9): an instance is a harness (Claude
 * Code, Codex) and an id, defined once in the gateway and turned on per worker, with per-worker overrides. This
 * module holds the forms' state and its conversion to requests, the status line of an instance on a worker, and the
 * BFF calls. Secrets never come back from the gateway: the forms know only that they are set, and send a value only
 * when the user typed a new one.
 */

export const instanceKeyOf = (instance: Pick<ui.ProviderInstance, "harness" | "id">): string =>
  `${Provider[instance.harness]}:${instance.id}`;

export const harnessKey = (harness: Provider): ProviderKey => providerKeyOf(harness) ?? "CODEX";

export const ruleKind = (kind: ProviderProfileKind): ProfileKind =>
  kind === ProviderProfileKind.CLIPROXYAPI ? "endpoint" : "native";

/** Accent colors offered in the forms (shown as a marker in the model picker). */
export const accentColors = [
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#16a34a",
  "#0d9488",
] as const;

/** One variable row of a form. A kept secret has `value` empty and `keep` set until the user replaces it. */
export interface EnvVarDraft {
  readonly key: string;
  name: string;
  value: string;
  secret: boolean;
  /** An existing secret left as it is (its value never reaches the browser). */
  keep: boolean;
  /** Name of the secret the gateway stores for this row ("" = none); kept by that name. */
  storedName: string;
}

/** "keep" the stored key, "replace" it with a new one, or "clear" it. */
export type KeyAction = "keep" | "replace" | "clear";

let rowKey = 0;

export const envRow = (init: Partial<Omit<EnvVarDraft, "key">> = {}): EnvVarDraft => ({
  key: `env-${++rowKey}`,
  name: "",
  value: "",
  secret: false,
  keep: false,
  storedName: "",
  ...init,
});

export const envDrafts = (env: readonly ui.ProfileEnvVarSettings[]): EnvVarDraft[] =>
  env.map((v) =>
    envRow({ name: v.name, value: v.value, secret: v.secret, keep: v.secret, storedName: v.secret ? v.name : "" }),
  );

/** Rows as the gateway takes them: a kept secret goes without its value (the stored one stays). */
export const envInput = (rows: readonly EnvVarDraft[]): MessageInitShape<typeof ui.ProfileEnvVarInputSchema>[] =>
  rows.map((row) => ({
    name: row.name.trim(),
    secret: row.secret,
    ...(!(row.secret && row.keep) && { value: row.value }),
  }));

/** Problems of variable rows, by row key. */
export interface EnvProblems {
  [rowKey: string]: string;
}

/** Problems of variable rows by row key, with the same rules as the gateway and the worker. */
export function envProblems(kind: ProviderProfileKind, rows: readonly EnvVarDraft[]): EnvProblems {
  const problems: EnvProblems = {};

  const shared = new Map(
    envListProblems(
      ruleKind(kind),
      rows.map((row) => ({ name: row.name.trim(), value: row.secret && row.keep ? "" : row.value })),
    ).map(({ index, message }) => [index, message]),
  );

  for (const [index, row] of rows.entries()) {
    const name = row.name.trim();

    const problem =
      shared.get(index) ??
      (row.secret && !row.keep && !row.value ? "Enter the secret value." : undefined) ??
      (row.keep && name !== row.storedName ? "Enter the secret value again to use a different name." : undefined);

    if (problem) problems[row.key] = problem;
  }

  return problems;
}

/** Launch arguments typed on one line: split on spaces, quotes keep spaces ("-c" "model=\"x y\""). */
export function splitArgs(text: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: string | undefined;
  let started = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;

    if (quote) {
      if (ch === quote) quote = undefined;
      else if (ch === "\\" && quote === '"' && i + 1 < text.length) current += text[++i];
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += ch;
      started = true;
    }
  }

  if (started) args.push(current);

  return args;
}

/** The inverse of splitArgs for showing stored arguments. */
export const joinArgs = (args: readonly string[]): string =>
  args.map((a) => (a === "" || /[\s"'\\]/.test(a) ? `"${a.replace(/["\\]/g, "\\$&")}"` : a)).join(" ");

// ------------------------------------------------------------------ the definition (global)

export interface InstanceDraft {
  proxyId: string;
  harness: Provider;
  id: string;
  /** The id follows the label until the user edits it (new instances only). */
  idEdited: boolean;
  label: string;
  accentColor: string;
  kind: ProviderProfileKind;
  env: EnvVarDraft[];
  binaryPath: string;
  homePath: string;
  shadowHomePath: string;
  launchArgs: string;
  acpArgs: ArgumentRow[];
  ownLogin: boolean;
  settingsText: string;
  userConfiguration: UserConfigurationDraft;
  /** New instances: where they run. */
  allWorkers: boolean;
  workerIds: string[];
}

export function newDraft(harness: Provider, workerIds: string[]): InstanceDraft {
  return {
    proxyId: "",
    harness,
    id: "",
    idEdited: false,
    label: "",
    accentColor: "",
    kind:
      harness === Provider.ANTIGRAVITY || harness === Provider.ACP
        ? ProviderProfileKind.NATIVE
        : ProviderProfileKind.CLIPROXYAPI,
    env: [],
    binaryPath: "",
    homePath: "",
    shadowHomePath: "",
    launchArgs: "",
    acpArgs: [],
    ownLogin: false,
    settingsText: "",
    userConfiguration: configurationDraftOf(undefined, harness),
    allWorkers: harness !== Provider.ACP && workerIds.length === 0,
    workerIds,
  };
}

export function draftOf(instance: ui.ProviderInstance): InstanceDraft {
  return {
    proxyId: instance.proxyId,
    harness: instance.harness,
    id: instance.id,
    idEdited: true,
    label: instance.label,
    accentColor: instance.accentColor,
    kind: instance.kind,
    env: envDrafts(instance.env),
    binaryPath: instance.runtime?.binaryPath ?? "",
    homePath: instance.runtime?.homePath ?? "",
    shadowHomePath: instance.runtime?.shadowHomePath ?? "",
    launchArgs: joinArgs(instance.runtime?.launchArgs ?? []),
    acpArgs: argumentRows(instance.runtime?.launchArgs ?? []),
    ownLogin: instance.runtime?.ownLogin ?? false,
    settingsText: instance.runtime?.settingsText ?? "",
    userConfiguration: configurationDraftOf(instance.runtime?.userConfiguration, instance.harness),
    allWorkers: instance.allWorkers,
    workerIds: instance.workers.filter((w) => w.enabled).map((w) => w.workerId),
  };
}

/** An id from a label: lowercase letters, digits and dashes. */
export function idFromLabel(label: string): string {
  return label
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 40);
}

export const INSTANCE_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export interface DraftProblems {
  label?: string;
  id?: string;
  proxyId?: string;
  workers?: string;
  command?: string;
  env: EnvProblems;
}

export function draftProblems(
  draft: InstanceDraft,
  options: { builtIn: boolean; creating: boolean; takenIds: ReadonlySet<string> },
): DraftProblems {
  const problems: DraftProblems = { env: envProblems(draft.kind, draft.env) };

  if (draft.harness === Provider.ACP && !draft.binaryPath.trim())
    problems.command = "Enter the executable name or path.";

  if (!options.builtIn && !draft.label.trim()) problems.label = "Give the instance a label.";

  if (options.creating) {
    const id = draft.id.trim();

    if (!INSTANCE_ID.test(id)) problems.id = "Use lowercase letters, digits, - and _ (start with a letter or digit).";
    else if (id === "native") problems.id = "Choose another instance ID. “native” is reserved.";
    else if (options.takenIds.has(id)) problems.id = `${harnessName(draft.harness)} already has an instance “${id}”.`;

    if ((!draft.allWorkers && draft.workerIds.length === 0) || (draft.harness === Provider.ACP && draft.allWorkers))
      problems.workers =
        draft.harness === Provider.ACP
          ? "Choose at least one of your workers."
          : "Choose at least one worker, or all workers.";
  }

  if (draft.kind === ProviderProfileKind.CLIPROXYAPI) {
    if (!draft.proxyId) problems.proxyId = "Choose a proxy, or add one.";
  }

  return problems;
}

export const hasProblems = (problems: DraftProblems): boolean =>
  Boolean(
    problems.label ||
    problems.id ||
    problems.proxyId ||
    problems.command ||
    problems.workers ||
    Object.keys(problems.env).length > 0,
  );

export function saveRequest(
  draft: InstanceDraft,
  options: { creating: boolean; expectedRevision: bigint },
): ui.SaveProviderInstanceRequest {
  const acp = draft.harness === Provider.ACP;
  const allWorkers = !acp && draft.allWorkers;
  const endpoint = !acp && draft.kind === ProviderProfileKind.CLIPROXYAPI;

  return create(ui.SaveProviderInstanceRequestSchema, {
    harness: draft.harness,
    id: draft.id.trim(),
    create: options.creating,
    label: draft.label.trim(),
    kind: acp ? ProviderProfileKind.NATIVE : draft.kind,
    proxyId: endpoint ? draft.proxyId : "",
    env: envInput(draft.env),
    runtime: acp
      ? { binaryPath: draft.binaryPath, launchArgs: draft.acpArgs.map((row) => row.value) }
      : {
          binaryPath: draft.binaryPath.trim(),
          homePath: draft.homePath.trim(),
          shadowHomePath: draft.shadowHomePath.trim(),
          launchArgs: splitArgs(draft.launchArgs),
          ownLogin: draft.ownLogin,
          settingsText: draft.settingsText,
          userConfiguration: configurationInput(draft.harness, draft.userConfiguration),
        },
    accentColor: draft.accentColor,
    expectedRevision: options.expectedRevision,
    ...(options.creating && { allWorkers, workerIds: allWorkers ? [] : draft.workerIds }),
  });
}

// ------------------------------------------------------------------ overrides on one worker

/** A field of the worker's overrides: unset follows the definition. */
export interface OverrideDraft {
  userConfiguration: UserConfigurationDraft | undefined;
  settingsText: string;
  proxyId: string;
  binaryPath: string | undefined;
  homePath: string | undefined;
  shadowHomePath: string | undefined;
  launchArgs: string | undefined;
  acpArgs: ArgumentRow[];
  acpArgsSet: boolean;
  env: EnvVarDraft[];
}

export function overrideDraftOf(on: ui.InstanceOnWorker | undefined): OverrideDraft {
  const o = on?.overrides;

  return {
    proxyId: o?.proxyId ?? "",
    userConfiguration: o?.userConfiguration ? configurationDraftOf(o.userConfiguration) : undefined,
    settingsText: o?.settingsText ?? "",
    binaryPath: o?.binaryPath,
    homePath: o?.homePath,
    shadowHomePath: o?.shadowHomePath,
    acpArgs: argumentRows(o?.launchArgs ?? []),
    acpArgsSet: o?.launchArgsSet ?? false,
    launchArgs: o?.launchArgsSet ? joinArgs(o.launchArgs) : undefined,
    env: envDrafts(o?.env ?? []),
  };
}

export function overrideRequest(
  instance: ui.ProviderInstance,
  workerId: string,
  draft: OverrideDraft,
  storedSettings: string | undefined,
): ui.SetInstanceWorkerRequest {
  const endpoint = instance.kind === ProviderProfileKind.CLIPROXYAPI;

  const settingsText = draft.settingsText !== (storedSettings ?? "") ? draft.settingsText : undefined;

  return create(ui.SetInstanceWorkerRequestSchema, {
    harness: instance.harness,
    id: instance.id,
    workerId,
    overrides:
      instance.harness === Provider.ACP
        ? {
            binaryPath: draft.binaryPath,
            launchArgsSet: draft.acpArgsSet,
            launchArgs: draft.acpArgsSet ? draft.acpArgs.map((row) => row.value) : [],
            env: envInput(draft.env),
          }
        : {
            settingsText,
            userConfiguration: configurationInput(instance.harness, draft.userConfiguration),
            ...(draft.binaryPath !== undefined && { binaryPath: draft.binaryPath }),
            ...(draft.homePath !== undefined && { homePath: draft.homePath }),
            ...(draft.shadowHomePath !== undefined && { shadowHomePath: draft.shadowHomePath }),
            launchArgsSet: draft.launchArgs !== undefined,
            launchArgs: draft.launchArgs !== undefined ? splitArgs(draft.launchArgs) : [],
            env: envInput(draft.env),
            ...(endpoint && { proxyId: draft.proxyId }),
          },
  });
}

export interface OverrideProblems {
  env: EnvProblems;
}

export function overrideProblems(instance: ui.ProviderInstance, draft: OverrideDraft): OverrideProblems {
  return {
    env: envProblems(instance.kind, draft.env),
  };
}
