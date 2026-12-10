import type { InstanceDraft } from "./instances.ts";

export type RuntimeEdit = Partial<
  Pick<InstanceDraft, "binaryPath" | "homePath" | "shadowHomePath" | "launchArgs" | "userConfiguration">
>;

export function blurOnEnter(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
  if (event.key !== "Enter" || event.isComposing) return;
  event.preventDefault();
  event.currentTarget.blur();
}

const editable = [
  "label",
  "accentColor",
  "kind",
  "proxyId",
  "ownLogin",
  "env",
  "settingsText",
  "acpArgs",
  "binaryPath",
  "homePath",
  "shadowHomePath",
  "launchArgs",
  "userConfiguration",
] as const satisfies readonly (keyof InstanceDraft)[];

// Row keys belong to the editor. They are regenerated when reading the same saved rows.
const content = (value: InstanceDraft[(typeof editable)[number]]) =>
  JSON.stringify(value, (key, entry) => (key === "key" ? undefined : entry));

export function definitionEdits(saved: InstanceDraft, draft: InstanceDraft): Partial<InstanceDraft> {
  const edits: Partial<InstanceDraft> = {};

  function record<K extends (typeof editable)[number]>(key: K) {
    if (content(saved[key]) !== content(draft[key])) edits[key] = draft[key];
  }

  editable.forEach(record);

  return edits;
}

export function reconcileDefinition(draft: InstanceDraft, acknowledged: InstanceDraft, saved: InstanceDraft) {
  function reconcile<K extends (typeof editable)[number]>(key: K) {
    if (content(draft[key]) === content(acknowledged[key]) && content(draft[key]) !== content(saved[key]))
      draft[key] = saved[key];
  }

  editable.forEach(reconcile);
}
