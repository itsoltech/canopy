import type { ui } from "@canopy/contracts";

export const libraryCategories = [
  { key: "skills", label: "Skills", singular: "skill" },
  { key: "instructions", label: "Instructions", singular: "instruction" },
  { key: "settings", label: "Other settings", singular: "setting" },
] as const;

export type LibraryCategory = (typeof libraryCategories)[number];

export function categoryOf(item: ui.ImportLibraryCandidate): LibraryCategory["key"] {
  if (item.kind === "skill" || item.kind === "command") return "skills";

  if (item.kind === "instruction") return "instructions";

  return "settings";
}
