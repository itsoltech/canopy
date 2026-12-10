import { Clock, Deferred, Effect, type Scope } from "effect";
import type { ListedCatalog, MentionEntryInit } from "../../mentions/catalog.ts";
import type { CodexAppServerError } from "./app-server.ts";
import { codexAppEntries, codexPluginEntries, codexSkillEntries } from "./catalog.ts";
import { fail, type CodexThreadContext, type CodexThreadError } from "./thread-types.ts";

const OPTIONAL_FRESH_MS = 30_000;
const MAX_OPTIONAL_SCOPES = 100;

interface OptionalListing {
  entries?: MentionEntryInit[];
  note?: string;
  freshUntil: number;
  pending?: Deferred.Deferred<void> | undefined;
}

/**
 * Plugin marketplaces and account apps can require a network request. Wait briefly
 * for a first result, then let one lookup finish in the app-server's scope.
 */
function optionalListing(
  scope: Scope.Scope,
  name: string,
  load: (key: string, refresh: boolean) => Effect.Effect<MentionEntryInit[], CodexAppServerError>,
) {
  const listings = new Map<string, OptionalListing>();

  return Effect.fnUntraced(function* (key: string, refresh: boolean) {
    let listing = listings.get(key);

    if (!listing) {
      if (listings.size >= MAX_OPTIONAL_SCOPES) {
        const oldest = [...listings].find(([, candidate]) => !candidate.pending);

        if (!oldest) return { entries: [], note: `${name}: catalog is busy` };
        listings.delete(oldest[0]);
      }

      listing = { freshUntil: 0 };
      listings.set(key, listing);
    }

    const now = yield* Clock.currentTimeMillis;
    const current = listing;

    if (!current.pending && (refresh || current.freshUntil <= now)) {
      const done = Deferred.makeUnsafe<void>();
      current.pending = done;

      yield* load(key, refresh).pipe(
        Effect.timeout("35 seconds"),
        Effect.match({
          onFailure: (error) => {
            current.note = error.message;
          },
          onSuccess: (entries) => {
            current.entries = entries;
            delete current.note;
          },
        }),
        Effect.ensuring(
          Effect.gen(function* () {
            current.freshUntil = (yield* Clock.currentTimeMillis) + OPTIONAL_FRESH_MS;
            current.pending = undefined;
            yield* Deferred.succeed(done, undefined);
          }),
        ),
        Effect.forkIn(scope, { startImmediately: true }),
      );
    }

    if (current.pending && (refresh || !current.entries))
      yield* Deferred.await(current.pending).pipe(Effect.timeoutOption("2 seconds"));

    const note = current.pending ? "still loading" : current.note;

    return { entries: current.entries ?? [], ...(note && { note: `${name}: ${note}` }) };
  });
}

export function codexMentionCatalog({ codex, options }: CodexThreadContext, scope: Scope.Scope) {
  const plugins = optionalListing(scope, "plugins", (cwd) =>
    codex.request("plugin/list", { cwds: [cwd] }).pipe(Effect.map(codexPluginEntries)),
  );

  const apps = optionalListing(scope, "apps", (_, refresh) =>
    codex.request("app/list", { forceRefetch: refresh }).pipe(Effect.map(codexAppEntries)),
  );

  return Effect.fn("CodexThreads.listMentionCatalog")(function* (
    cwd: string,
    refresh: boolean,
  ): Effect.fn.Return<ListedCatalog, CodexThreadError> {
    const skills = codexSkillEntries(
      yield* codex
        .request("skills/list", { cwds: [cwd], forceReload: refresh })
        .pipe(Effect.mapError(fail("", "skills/list"))),
    );

    const [listedPlugins, listedApps] = yield* Effect.all(
      [
        plugins(cwd, refresh),
        options.connectors
          ? apps("", refresh)
          : Effect.succeed({ entries: [], note: "apps: account connectors are off on this worker" }),
      ],
      { concurrency: "unbounded" },
    );

    return {
      entries: [...skills.entries, ...listedPlugins.entries, ...listedApps.entries],
      notes: [
        ...skills.notes,
        "commands: Codex runs no slash commands from turn input (its /commands belong to the Codex TUI)",
        ...(listedPlugins.note ? [listedPlugins.note] : []),
        ...(listedApps.note ? [listedApps.note] : []),
      ],
    };
  });
}
