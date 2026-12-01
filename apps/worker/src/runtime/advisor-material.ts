import { isAbsolute, relative, resolve } from "node:path";
import { copySafePath, copySecret } from "@canopy/domain/workspace-copy";
import type { FileChange, Plan } from "@canopy/contracts";

export const compactAdvisorText = (text: string, limit = 11_000) => {
  const clean = text.trim();

  return clean.length <= limit ? clean : `${clean.slice(0, limit)}\n[Excerpt ends here]`;
};

interface ObservedChange {
  path: string;
  change: string;
  movePath: string;
  patch: string;
}

/** Only completed adapter edits from this turn. A shared checkout has no reliable per-turn Git diff. */
export class AdvisorChanges {
  readonly #items = new Map<string, ObservedChange[]>();

  constructor(readonly redact: (text: string) => string) {}

  record(cwd: string, itemId: string, file: FileChange): void {
    if (!this.#items.has(itemId) && this.#items.size >= 24) return;
    const changes: ObservedChange[] = [];

    for (const { path, kind, movePath, diff } of file.changes) {
      const name = relativeFile(cwd, path);
      const moved = movePath ? relativeFile(cwd, movePath) : "";

      if (!name || (movePath && !moved)) continue;
      changes.push({
        path: this.redact(name),
        movePath: this.redact(moved),
        change: kind,
        patch: compactAdvisorText(this.redact(diff), 3500),
      });

      if (changes.length === 12) break;
    }

    if (changes.length) this.#items.set(itemId, changes);
  }

  get hasChanges(): boolean {
    return this.#items.size > 0;
  }

  get hasPatch(): boolean {
    return [...this.#items.values()].some((files) => files.some((file) => file.patch));
  }

  snapshot() {
    const files = [...this.#items.values()].flat();
    const summary = [...new Set(files.map(({ path, movePath }) => (movePath ? `${path} → ${movePath}` : path)))];

    return {
      summary: compactAdvisorText(summary.join("\n"), 800),
      material: files
        .map(({ path, movePath, change, patch }) =>
          [`${change}: ${path}${movePath ? ` → ${movePath}` : ""}`, patch].filter(Boolean).join("\n"),
        )
        .join("\n\n"),
    };
  }
}

export function relativeFile(cwd: string, path: string) {
  const name = relative(cwd, resolve(cwd, path)).replaceAll("\\", "/");

  return !isAbsolute(name) &&
    copySafePath(name) &&
    !copySecret(name) &&
    !name
      .split("/")
      .some((part) => part.startsWith(".") || /^(?:thread-secrets|auth\.json|tokens?\.json)$/iu.test(part))
    ? name
    : "";
}

export function advisorPlan(plan: Plan): string {
  return (
    plan.text.trim() ||
    plan.steps
      .map((step) => step.text.trim())
      .filter(Boolean)
      .join("\n")
  );
}
