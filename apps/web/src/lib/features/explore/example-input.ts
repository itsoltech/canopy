import { tryOwnMaterial as ownMaterial } from "@canopy/client-state/discovery/example-input";
import { taskHref } from "./catalog.ts";

export { exampleInput, missingMaterial } from "@canopy/client-state/discovery/example-input";

export function tryOwnMaterial(message: string) {
  const example = ownMaterial(message);

  if (example) return { ...example, href: `${taskHref(example.id)}&input=own` };
}
