const openedBots = new Map<string, string>();
const storageKey = (scope: string) => `canopy:last-opened-bot:${scope}`;

export function lastOpenedBot(scope: string): string | undefined {
  const opened = openedBots.get(scope);

  if (opened) return opened;

  try {
    return localStorage.getItem(storageKey(scope)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberOpenedBot(scope: string, botId: string): void {
  openedBots.set(scope, botId);

  try {
    localStorage.setItem(storageKey(scope), botId);
  } catch {
    // Navigation still works in profiles that deny local storage.
  }
}
