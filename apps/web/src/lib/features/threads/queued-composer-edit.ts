import type { Mention, PermissionMode, ui } from "@canopy/contracts";

export interface QueuedComposerEdit {
  text: string;
  playfulMode: boolean;
  mentions: Mention[];
  quotes: ui.Quote[];
  attachmentIds: string[];
  model?: string;
  effort?: string;
  serviceTier?: string;
  permissionMode?: PermissionMode;
}

export interface QueuedComposerProps {
  editing?: ui.Turn | undefined;
  onsave?: ((turn: ui.Turn, edit: QueuedComposerEdit) => Promise<string | undefined>) | undefined;
  oncancel?: (() => void) | undefined;
}
