import { tabName, tabPath, tabDirty, type WorkspaceEntry } from "@canopy/domain/workspace-modules";

interface TabRow {
  id: string;
  name: string;
  path: string;
  preview: boolean;
  dirty: boolean;
  busy: boolean;
  error: string;
  file?: string | undefined;
  pullRequest?: string | undefined;
  livePreview?: boolean;
  diff?: boolean | undefined;
}

export function workspaceTabRows(title: string, entries: readonly WorkspaceEntry[]): TabRow[] {
  return [
    { id: "thread", name: title, path: "", preview: false, dirty: false, busy: false, error: "" },
    ...entries.map((tab) => ({
      id: tab.id,
      name: tabName(tab),
      path: tabPath(tab),
      preview: tab.preview,
      dirty: tabDirty(tab),
      busy: tab.kind === "file" && tab.document.busy,
      error: tab.kind === "file" ? tab.document.error : "",
      livePreview: tab.kind === "module" && tab.module === "preview",
      file: tab.kind === "file" ? tab.document.path : undefined,
      pullRequest: tab.kind === "module" && tab.module === "pull-requests" ? tab.resource : undefined,
      diff: tab.kind === "module" && tab.module === "diff",
    })),
  ];
}

/**
 * The title is pinned at index zero. Fit all files first, without a menu. Otherwise
 * find the longest run containing the active file, preferring earlier tabs on ties.
 * The active file can shrink past its normal minimum on its own.
 */
export function fitWorkspaceTabs(widths: number[], active: number, width: number, menu: number) {
  if (widths.reduce((sum, size) => sum + size, 0) <= width) return { start: 1, end: widths.length };

  const available = width - widths[0]! - menu;
  const anchor = Math.max(1, active);
  let start = anchor;
  let end = active + 1;
  let left = 1;
  let used = 0;

  for (let right = 1; right < widths.length; right++) {
    used += widths[right]!;

    while (used > available && left < anchor && left <= right) used -= widths[left++]!;

    if (used > available && left === anchor) break;

    if (right >= anchor && right + 1 - left > end - start) {
      start = left;
      end = right + 1;
    }
  }

  return { start, end };
}
