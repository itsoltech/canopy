import { isAbsolute, relative, resolve } from "node:path";
import type { FileChange, Plan } from "@canopy/contracts";

const HIDDEN_FILE = /(^|\/)(?:\.[^/]+|.*\.(?:key|pem|pfx|p12)|credentials[^/]*|secrets?[^/]*)($|\/)/i;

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

  record(cwd: string, itemId: string, file: FileChange): void {
    const changes = file.changes.flatMap(({ path, kind, movePath, diff }) => {
      const name = relativeFile(cwd, path);
      const moved = movePath ? relativeFile(cwd, movePath) : "";

      return name && (!movePath || moved)
        ? [{ path: name, movePath: moved, change: kind, patch: compactAdvisorText(diff, 3500) }]
        : [];
    });

    if (changes.length && (this.#items.has(itemId) || this.#items.size < 24))
      this.#items.set(itemId, changes.slice(0, 12));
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

function relativeFile(cwd: string, path: string) {
  const name = relative(cwd, resolve(cwd, path)).replaceAll("\\", "/");

  return name && !isAbsolute(name) && !name.startsWith("../") && name !== ".." && !HIDDEN_FILE.test(name) ? name : "";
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
