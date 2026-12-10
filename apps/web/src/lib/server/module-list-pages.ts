import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { markModuleHomeUnsupported, unsupportedModuleList, type ModuleHome } from "./module-list-homes.ts";
import { restartModuleList, type ModuleHomePosition } from "./module-list-session.ts";

export interface ModulePage<Row, Source> {
  items: Row[];
  sources: Source[];
  snapshot: string;
  nextCursor: string;
  listContractVersion: number;
  availableRepositories: string[];
}

interface Frontier<Row, Source> {
  home: ModuleHome;
  page: ModulePage<Row, Source>;
  next?: ModulePage<Row, Source>;
  offset: number;
  cursor: string;
}

type ReadHome<Row, Source> = (
  home: ModuleHome,
  cursor: string,
  signal: AbortSignal,
) => Promise<ModulePage<Row, Source>>;

const textOrder = (a: string, b: string) => (a < b ? -1 : Number(a > b));

function compare<Row>(
  a: Row,
  b: Row,
  aHome: string,
  bHome: string,
  timestamp: (row: Row) => Timestamp | undefined,
  canonicalKey: (row: Row) => string,
) {
  const first = timestamp(a);
  const second = timestamp(b);
  const seconds = (second?.seconds ?? 0n) - (first?.seconds ?? 0n);

  if (seconds) return seconds > 0n ? 1 : -1;

  return (
    (second?.nanos ?? 0) - (first?.nanos ?? 0) || textOrder(aHome, bHome) || textOrder(canonicalKey(a), canonicalKey(b))
  );
}

function offline(cause: ConnectError) {
  return (
    [Code.Unavailable, Code.DeadlineExceeded].includes(cause.code) ||
    cause.metadata.get("canopy-error-scope") === "computer"
  );
}

async function fetchHome<Row, Source>(
  home: ModuleHome,
  position: ModuleHomePosition | undefined,
  continuing: boolean,
  options: MergeOptions<Row, Source>,
): Promise<Frontier<Row, Source> | { homeId: string; projectAbsent: true } | undefined> {
  const { projectFiltered, strictHome, invalidateOffline, requiresV2, limit, read, signal } = options;

  if (home.state !== "ready") {
    if (position && (home.state !== "offline" || invalidateOffline)) throw restartModuleList();

    if (requiresV2 && strictHome && home.state === "unsupported") throw unsupportedModuleList();

    return;
  }

  if (continuing && !position) {
    home.state = "unavailable";
    home.detail = "Refresh to include this computer.";

    return;
  }

  const readPage = async (cursor: string) => {
    const page = await read(home, cursor, signal);

    if (requiresV2 && !(page.listContractVersion >= 2)) throw unsupportedModuleList();

    return page;
  };

  try {
    const previous = position && "homePageCursor" in position ? position : undefined;
    const page = await readPage(previous?.homePageCursor ?? "");
    const offset = previous?.consumedOffset ?? 0;
    const cursor = previous?.homePageCursor ?? page.snapshot;

    if (position && "projectAbsent" in position) throw restartModuleList();

    if (!cursor || offset > page.items.length) throw restartModuleList();

    const next = page.nextCursor && page.items.length - offset < limit ? await readPage(page.nextCursor) : undefined;

    return { home, page, ...(next && { next }), offset, cursor };
  } catch (cause) {
    signal.throwIfAborted();
    const failure = ConnectError.from(cause);

    if (
      !strictHome &&
      home.homeId &&
      projectFiltered &&
      (!position || "projectAbsent" in position) &&
      failure.code === Code.NotFound
    )
      return { homeId: home.homeId, projectAbsent: true };

    if (
      position &&
      [Code.NotFound, Code.PermissionDenied, Code.FailedPrecondition, Code.Unimplemented].includes(failure.code) &&
      !offline(failure)
    )
      throw restartModuleList();

    if (position && invalidateOffline && offline(failure)) throw restartModuleList();

    if (requiresV2 && !strictHome && failure.code === Code.Unimplemented) {
      markModuleHomeUnsupported(home);

      return;
    }

    if (strictHome || !home.homeId) throw failure;

    home.state = offline(failure) ? "offline" : failure.code === Code.Unimplemented ? "unsupported" : "unavailable";

    return undefined;
  }
}

interface MergeOptions<Row, Source> {
  homes: ModuleHome[];
  positions?: readonly ModuleHomePosition[];
  projectFiltered?: boolean;
  strictHome?: boolean;
  invalidateOffline?: boolean;
  requiresV2?: boolean;
  read: ReadHome<Row, Source>;
  timestamp: (row: Row) => Timestamp | undefined;
  canonicalKey: (row: Row) => string;
  limit: number;
  signal: AbortSignal;
}

export async function mergeModuleList<Row, Source>(options: MergeOptions<Row, Source>) {
  const { homes, positions, timestamp, canonicalKey, limit, signal } = options;
  const byHome = new Map(positions?.map((position) => [position.homeId, position]));
  const known = new Set(homes.map((home) => home.homeId));

  if (positions?.some((position) => !known.has(position.homeId))) throw restartModuleList();

  const results = await Promise.allSettled(
    homes.map((home) => fetchHome(home, byHome.get(home.homeId), !!positions, options)),
  );

  signal.throwIfAborted();

  const visible = results.flatMap((result) => {
    if (result.status === "rejected") throw result.reason;

    return result.value ? [result.value] : [];
  });

  const frontiers = visible.filter((entry) => "page" in entry);
  const absent = visible.filter((entry) => "projectAbsent" in entry);
  const sources = frontiers.flatMap(({ page, home }) => page.sources.map((value) => ({ value, homeId: home.homeId })));
  const servedHomes = frontiers.map(({ home }) => home.homeId);
  const listContractVersion = Math.max(1, ...frontiers.map(({ page }) => page.listContractVersion));
  const repositories = new Map<string, string>();

  for (const { page } of frontiers)
    for (const name of page.availableRepositories) {
      const key = name.toLowerCase();

      if (!repositories.has(key)) repositories.set(key, name);
    }

  const availableRepositories = [...repositories].sort(([a], [b]) => textOrder(a, b)).map(([, name]) => name);

  const items = mergeFrontiers(frontiers, limit, (a, b, first, second) =>
    compare(a, b, first, second, timestamp, canonicalKey),
  );

  const next = frontiers.some(({ page, offset }) => offset < page.items.length || page.nextCursor)
    ? [
        ...absent,
        ...frontiers.map(({ home, offset, cursor }) => ({
          homeId: home.homeId,
          homePageCursor: cursor,
          consumedOffset: offset,
        })),
      ]
    : [];

  return { homes, sources, items, next, servedHomes, listContractVersion, availableRepositories };
}

function mergeFrontiers<Row, Source>(
  frontiers: Frontier<Row, Source>[],
  limit: number,
  order: (a: Row, b: Row, aHome: string, bHome: string) => number,
) {
  const items: { value: Row; homeId: string }[] = [];

  while (items.length < limit) {
    let first: { row: Row; frontier: Frontier<Row, Source> } | undefined;

    for (const frontier of frontiers) {
      if (frontier.offset === frontier.page.items.length && frontier.next) {
        frontier.cursor = frontier.page.nextCursor;
        frontier.page = frontier.next;
        delete frontier.next;
        frontier.offset = 0;
      }

      const row = frontier.page.items[frontier.offset];

      if (row && (!first || order(row, first.row, frontier.home.key, first.frontier.home.key) < 0))
        first = { row, frontier };
    }

    if (!first) break;
    first.frontier.offset++;
    items.push({ value: first.row, homeId: first.frontier.home.homeId });
  }

  return items;
}
