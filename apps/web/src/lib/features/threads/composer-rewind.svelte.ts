import type { ui } from "@canopy/contracts";
import type { ComposerSnapshot, WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
import { composerTurnContent } from "./composer-turn-content.ts";

/** Keep an unsent draft in memory while the rewound message occupies the same composer. */
export class ComposerRewind {
  saved = $state.raw<readonly ComposerSnapshot[]>([]);

  constructor(readonly composer: WebComposerDraft) {}

  load(turn: ui.Turn) {
    const before = this.composer.snapshot();
    this.composer.restore(composerTurnContent(turn, turn.messageText));

    if (before.text || before.files.length || before.quotes.length) this.saved = [...this.saved, before];
  }

  swap() {
    const saved = this.saved[0];

    if (!saved) return;
    const current = this.composer.snapshot();
    this.composer.restore(saved);
    this.saved = [...this.saved.slice(1), current];
  }
}
