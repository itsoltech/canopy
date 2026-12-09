interface ProjectSecretFilter {
  values(): Iterable<string>;
  hasValues?(): boolean;
  journalValues?(): Iterable<string>;
  retains(turnId: string): boolean;
  fence(): void;
}

export interface ProjectSecretFileMasks {
  readonly values: Set<string>;
  readonly paths: Set<string>;
}

const readyThreads = new Set<string>();
const sessions = new Map<string, number>();
const filters = new Map<string, ProjectSecretFilter>();
const fileMasks = new Map<string, ProjectSecretFileMasks>();

/** The adapter calls ready only after verifying the current session's synchronous tool output filter. */
export function projectSecretGuard(threadId: string) {
  const currentSession = () => sessions.get(threadId) ?? 0;
  let session = currentSession();

  return {
    ready: () => {
      if (session === currentSession()) readyThreads.add(threadId);
    },
    reset: () => {
      if (session !== currentSession()) return;
      session++;
      sessions.set(threadId, session);
      readyThreads.delete(threadId);
      filters.get(threadId)?.fence();
    },
    isReady: () => session === currentSession() && readyThreads.has(threadId),
    hasValues: () => {
      const filter = filters.get(threadId);

      return filter?.hasValues?.() ?? (filter ? !filter.values()[Symbol.iterator]().next().done : false);
    },
    redact: (text: string) => redactSecretText(text, secretPatterns(projectSecretValues(threadId))),
    snapshotRedactor(retained: Iterable<string>) {
      const patterns = secretPatterns([...projectSecretValues(threadId), ...retained]);

      return (text: string) => redactSecretText(text, patterns);
    },
  };
}

export function bindProjectSecretFilter(threadId: string, filter: ProjectSecretFilter): () => void {
  filters.set(threadId, filter);

  return () => {
    if (filters.get(threadId) === filter) filters.delete(threadId);
  };
}

/** The live Codex relay owns these masks for the lifetime of the bound native session. */
export function bindProjectSecretFileMasks(threadId: string, masks: ProjectSecretFileMasks): () => void {
  fileMasks.set(threadId, masks);

  return () => {
    if (fileMasks.get(threadId) === masks) fileMasks.delete(threadId);
  };
}

export function rememberProjectSecretFile(
  threadId: string,
  values: readonly string[],
  path: string,
  requestId: string,
) {
  const masks = fileMasks.get(threadId);

  if (!masks) return;

  for (const value of values) masks.values.add(value);
  masks.paths.add(path);
  masks.paths.add(requestId);
}

export function* projectSecretValues(threadId: string): Iterable<string> {
  yield* filters.get(threadId)?.values() ?? [];
  yield* fileMasks.get(threadId)?.values ?? [];
}

export function* projectSecretJournalValues(threadId: string): Iterable<string> {
  const filter = filters.get(threadId);
  const masks = fileMasks.get(threadId);
  yield* filter?.journalValues?.() ?? filter?.values() ?? [];
  yield* masks?.values ?? [];
  yield* masks?.paths ?? [];
}

export function retainsProjectSecretOutput(threadId: string, turnId: string): boolean {
  return filters.get(threadId)?.retains(turnId) ?? false;
}

export function secretPatterns(values: Iterable<string>): string[] {
  const patterns = new Set<string>();

  for (const value of values) {
    if (!value) continue;
    patterns.add(value);
    patterns.add(JSON.stringify(value).slice(1, -1));
  }

  return [...patterns].sort((a, b) => b.length - a.length);
}

export function redactSecretText(text: string, patterns: readonly string[]): string {
  for (const pattern of patterns) text = text.split(pattern).join("[REDACTED]");

  return text;
}
