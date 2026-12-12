import { constants, type Stats } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Option, Predicate, Schema } from "effect";

const generatedCache = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      fetched_at: Schema.String,
      client_version: Schema.String,
      identity: Schema.String,
      models: Schema.Array(Schema.Unknown),
    }),
  ),
);

const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const TTL_MS = 300_000;

// Codex 0.164–0.177 serializes the cache with serde_json::to_vec_pretty and fetched_at first.
const DATE_PREFIX = '{\n  "fetched_at": "';

// A leap year keeps February 29 valid. Expiry never changes the length of the date or the file.
const EXPIRED_YEAR = Buffer.from("2000");
const unavailable = "Codex could not expire its model cache. The listed models may be cached.";
const unconfirmed = "Codex returned its available models without confirming a fresh provider catalog.";

type Refresh =
  | { path: string; started: number; previous?: { identity: string; clientVersion: string } }
  | { detail: string };

async function withCacheFile<T>(path: string, access: number, use: (file: FileHandle, stat: Stats) => Promise<T>) {
  const entry = await lstat(path);

  if (!entry.isFile() || entry.nlink !== 1) throw new Error(unavailable);
  const file = await open(path, access | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    const stat = await file.stat();

    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== entry.dev || stat.ino !== entry.ino)
      throw new Error(unavailable);

    return await use(file, stat);
  } finally {
    await file.close();
  }
}

async function readCache(file: FileHandle, stat: Stats) {
  if (stat.size > MAX_CACHE_BYTES) throw new Error(unavailable);
  const buffer = Buffer.alloc(stat.size + 1);
  const { bytesRead } = await file.read(buffer);
  const source = buffer.toString("utf8", 0, bytesRead);
  const parsed = Option.getOrUndefined(generatedCache(source));

  if (
    bytesRead !== stat.size ||
    !parsed ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(parsed.fetched_at) ||
    !Number.isFinite(Date.parse(parsed.fetched_at)) ||
    !source.startsWith(`${DATE_PREFIX}${parsed.fetched_at}"`)
  )
    throw new Error(unavailable);

  return parsed;
}

/** Expire only the recognized timestamp on the open inode. A renamed replacement is never edited. */
export async function expireModelCache(home: string | undefined): Promise<Refresh> {
  if (!home || !isAbsolute(home)) return { detail: unavailable };
  const path = join(home, "models_cache.json");
  const started = Date.now();

  try {
    return await withCacheFile(path, constants.O_RDWR, async (file, stat) => {
      const parsed = await readCache(file, stat);
      const current = await file.stat();

      if (current.nlink !== 1 || current.mtimeMs !== stat.mtimeMs || current.size !== stat.size)
        return { detail: unavailable };

      // An already expired cache also forces OnlineIfUncached to discover models.
      if (Date.parse(parsed.fetched_at) >= Date.now() - TTL_MS) {
        const { bytesWritten } = await file.write(EXPIRED_YEAR, 0, EXPIRED_YEAR.length, DATE_PREFIX.length);

        if (bytesWritten !== EXPIRED_YEAR.length) return { detail: unavailable };
      }

      return { path, started, previous: { identity: parsed.identity, clientVersion: parsed.client_version } };
    });
  } catch (error) {
    return Predicate.hasProperty(error, "code") && error.code === "ENOENT"
      ? { path, started }
      : { detail: unavailable };
  }
}

/** Codex can answer model/list from memory. Look for an update to the shared cache during this call. */
export async function modelRefreshDetail(refresh: Refresh): Promise<string | undefined> {
  if ("detail" in refresh) return refresh.detail;

  try {
    return await withCacheFile(refresh.path, constants.O_RDONLY, async (file, stat) => {
      const current = await readCache(file, stat);

      const { previous } = refresh;

      if (previous && (current.identity !== previous.identity || current.client_version !== previous.clientVersion))
        return unconfirmed;

      return Date.parse(current.fetched_at) >= refresh.started ? undefined : unconfirmed;
    });
  } catch {
    return unconfirmed;
  }
}

const originalImage = Schema.is(
  Schema.Struct({
    slug: Schema.String,
    supports_image_detail_original: Schema.Literal(true),
  }),
);

/** model/list reports image input but only the native catalog distinguishes original detail. */
export async function originalImageModels(home: string | undefined): Promise<Set<string>> {
  if (!home || !isAbsolute(home)) return new Set();

  try {
    return await withCacheFile(join(home, "models_cache.json"), constants.O_RDONLY, async (file, stat) => {
      const cache = await readCache(file, stat);

      return new Set(cache.models.filter(originalImage).map((m) => m.slug));
    });
  } catch {
    return new Set();
  }
}
