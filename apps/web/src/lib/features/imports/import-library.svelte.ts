import type { ui } from "@canopy/contracts";
import { listImportLibrary } from "./api.ts";
import { suggestedImportKeys } from "@canopy/domain/import-look";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui as contracts } from "@canopy/contracts";

/** Kinds that become library skills (a skill name is one skill). */
const SKILLS: ReadonlySet<string> = new Set(["skill", "command"]);

function exclusiveChoice(item: ui.ImportLibraryCandidate): string | undefined {
  if (SKILLS.has(item.kind)) return `skill:${item.name}`;

  return item.kind === "setting" && item.name === "Permissions of new threads" ? "permissions" : undefined;
}

const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Could not load settings from this scan. Scan again.";

/**
 * Settings and library of a scan (docs/import.md, "Ustawienia i biblioteka"): what each item would change, and the
 * owner's choice. New items the gateway suggests start chosen; a conflict needs Replace or Keep both.
 */
export class ImportLibraryState {
  items = $state.raw<readonly ui.ImportLibraryCandidate[]>([]);
  loading = $state(false);
  error = $state("");
  /** key → action (import | replace | keep_both). */
  chosen = $state(new Map<string, string>());
  /** key → header names whose value the owner chose to bring from the CLI file (none by default). */
  secrets = $state(new Map<string, ReadonlySet<string>>());
  installTarget = $state("source");
  selector = $state(create(contracts.EnvironmentSelectorSchema, { everyone: true }));
  #request = 0;

  async load(scanId: string): Promise<void> {
    const request = ++this.#request;
    this.loading = true;
    this.error = "";

    try {
      const { items } = await listImportLibrary(scanId);

      if (request !== this.#request) return;
      this.items = items;
      this.chosen = new Map();
      this.selectSuggestions(this.suggestions(items));
      this.secrets = new Map();
    } catch (error) {
      if (request !== this.#request) return;
      this.items = [];
      this.chosen = new Map();
      this.error = errorText(error);
    } finally {
      if (request === this.#request) this.loading = false;
    }
  }

  clear(): void {
    this.#request++;
    this.loading = false;
    this.items = [];
    this.chosen = new Map();
    this.secrets = new Map();
    this.error = "";
    this.installTarget = "source";
    this.selector = create(contracts.EnvironmentSelectorSchema, { everyone: true });
  }

  /** New items only, without replacing an explicit choice of permission mode or skill version. */
  suggestions(matches: readonly ui.ImportLibraryCandidate[]): string[] {
    const candidates = new Set(suggestedImportKeys(matches));
    const taken = new Set(this.items.filter((item) => this.isChosen(item.key)).map(exclusiveChoice));

    return matches.flatMap((item) => {
      if (!candidates.has(item.key) || this.isChosen(item.key)) return [];
      const choice = exclusiveChoice(item);

      if (choice && taken.has(choice)) return [];

      if (choice) taken.add(choice);

      return [item.key];
    });
  }

  selectSuggestions(keys: readonly string[]): void {
    const next = new Map(this.chosen);

    for (const key of keys) next.set(key, "import");
    this.chosen = next;
  }

  clearChoices(items: readonly ui.ImportLibraryCandidate[]): void {
    const next = new Map(this.chosen);
    const secrets = new Map(this.secrets);

    for (const item of items) {
      next.delete(item.key);
      secrets.delete(item.key);
    }

    this.chosen = next;
    this.secrets = secrets;
  }

  isChosen(key: string): boolean {
    return this.chosen.has(key);
  }

  toggle(item: ui.ImportLibraryCandidate, on: boolean): void {
    const next = new Map(this.chosen);

    if (on) next.set(item.key, item.status === "conflict" ? (item.actions[0] ?? "replace") : "import");
    else next.delete(item.key);

    const choice = exclusiveChoice(item);

    if (on && choice)
      for (const other of this.items)
        if (other.key !== item.key && exclusiveChoice(other) === choice) next.delete(other.key);
    this.chosen = next;
  }

  setAction(key: string, action: string): void {
    const next = new Map(this.chosen);
    next.set(key, action);
    this.chosen = next;
  }

  actionOf(key: string): string {
    return this.chosen.get(key) ?? "";
  }

  choices(): MessageInitShape<typeof contracts.ImportLibraryChoiceSchema>[] {
    const installable = new Set(this.items.filter((i) => !i.libraryOnly && SKILLS.has(i.kind)).map((i) => i.key));

    return [...this.chosen].map(([key, action]) => ({
      key,
      action,
      secrets: [...(this.secrets.get(key) ?? [])],
      skillSelector:
        installable.has(key) && this.installTarget !== "source" && action !== "replace"
          ? this.installTarget === "all"
            ? { everyone: true }
            : this.selector
          : undefined,
    }));
  }

  hasSecret(key: string, name: string): boolean {
    return this.secrets.get(key)?.has(name) ?? false;
  }

  toggleSecret(key: string, name: string, on: boolean): void {
    const next = new Map(this.secrets);
    const names = new Set(next.get(key));

    if (on) names.add(name);
    else names.delete(name);
    next.set(key, names);
    this.secrets = next;
  }

  get count(): number {
    return this.chosen.size;
  }
}
