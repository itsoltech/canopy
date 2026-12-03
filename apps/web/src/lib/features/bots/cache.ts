import { botHistoryDirectory, BotViewCache } from "@canopy/client-state/bot-cache";
import { bots } from "@canopy/contracts";
import { loadHistory, saveBotHistory, reconcileBotHistory } from "../desktop/history.ts";

/** SPA memory, with private Electron persistence when the preload bridge is available. */
class ClientBotCache extends BotViewCache {
  async load(key: string) {
    const cached = this.get(key) ?? (await loadHistory(bots.BotCachedViewSchema, key));

    if (cached?.key === key) super.set(cached);

    return this.get(key);
  }
  override set(view: bots.BotCachedView, bytes?: number) {
    super.set(view, bytes);

    if (this.get(view.key) === view) saveBotHistory(view);
  }
  override reconcile(list: readonly bots.Bot[]) {
    if (!super.reconcile(list)) return false;
    void reconcileBotHistory(botHistoryDirectory(list));

    return true;
  }
}

export const botCache = new ClientBotCache();
