import { readBoundedBody } from "./bounded-body.ts";
import { isHttpError, json } from "@sveltejs/kit";
import { Schema } from "effect";
import {
  canonicalPluginPackagePath,
  MAX_PACKAGE_PIXELS,
  parsePluginManifest,
  parsePluginRepositoryUrl,
  PLUGIN_MANIFEST_MAX_BYTES,
  PLUGIN_MANIFEST_PATH,
  PLUGIN_ZIP_MAX_ENTRIES,
  PluginEntryRequiredError,
  pluginRepositoryRevision,
  verifyPluginAsset,
  writePluginZip,
  type PluginManifest,
} from "@canopy/domain/plugin-package";
import { MAX_ARCHIVE_BYTES } from "#lib/features/plugins/installation/zip.ts";
import { SOURCE_BYTES } from "#lib/features/plugins/runtime/protocol.ts";
import { requireSameOrigin } from "./files.ts";
import { resolvePluginRepository, type PluginRepositoryRevision } from "./plugin-repository-forges.ts";
import { decodeRepositoryJson, PluginRepositoryError, type RepositoryFetch } from "./plugin-repository-transport.ts";

const requestBodyLimit = 2048;
const mediaLimit = 4 * 1024 * 1024;
const requestTimeout = 25_000;
const maxInFlight = 3;
const noCache = { "cache-control": "no-store" };
const input = Schema.Struct({ url: Schema.String, previous: Schema.optionalKey(pluginRepositoryRevision) });

const invalidRequest = new PluginRepositoryError(
  400,
  "Provide the HTTPS URL of a public GitHub or GitLab.com repository.",
);

const archiveTooLarge = new PluginRepositoryError(422, "Keep the plugin package under 8 MiB.");
const text = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

function readManifest(bytes: Uint8Array): PluginManifest {
  try {
    return parsePluginManifest(JSON.parse(text.decode(bytes)));
  } catch (error) {
    if (error instanceof PluginEntryRequiredError) {
      throw new PluginRepositoryError(422, "Add an entry file to canopy.plugin.json for the plugin's contributions.");
    }

    throw new PluginRepositoryError(422, "Publish a valid canopy.plugin.json manifest using plugin API version 1.");
  }
}

function packagePaths(manifest: PluginManifest): string[] {
  const paths = [PLUGIN_MANIFEST_PATH];

  if (manifest.entry) paths.push(manifest.entry);
  paths.push(...new Set(Object.values(manifest.assets ?? {})));

  if (paths.length > PLUGIN_ZIP_MAX_ENTRIES) {
    throw new PluginRepositoryError(
      422,
      "List at most 64 files in the plugin package, including the manifest and entry.",
    );
  }

  const canonical = paths.map(canonicalPluginPackagePath);
  const names = new Set(canonical);

  if (paths.some((path) => !path.isWellFormed()) || names.size !== paths.length) {
    throw new PluginRepositoryError(422, "Use distinct, valid file paths for the manifest, entry and media.");
  }

  for (const path of canonical) {
    const parts = path.split("/");

    if (parts.some((_, index) => names.has(parts.slice(0, index).join("/")))) {
      throw new PluginRepositoryError(422, "Give each plugin file a path that does not overlap a directory.");
    }
  }

  return paths;
}

function checkSource(bytes: Uint8Array): void {
  try {
    if (!text.decode(bytes).includes("\0")) return;
  } catch {
    // Invalid UTF-8.
  }

  throw new PluginRepositoryError(422, "Save the plugin entry as a UTF-8 JavaScript file without NUL characters.");
}

async function buildArchive(revision: PluginRepositoryRevision): Promise<Uint8Array<ArrayBuffer>> {
  const manifestBytes = await revision.readFile(
    PLUGIN_MANIFEST_PATH,
    PLUGIN_MANIFEST_MAX_BYTES,
    new PluginRepositoryError(422, "Keep canopy.plugin.json within 64 KiB."),
  );

  const manifest = readManifest(manifestBytes);
  const paths = packagePaths(manifest);
  const files = [{ path: PLUGIN_MANIFEST_PATH, bytes: manifestBytes }];
  // A store-only ZIP has a 22-byte end record and 76 bytes plus two copies of the UTF-8 name per file.
  const overhead = paths.reduce((size, path) => size + 76 + 2 * encoder.encode(path).length, 22);
  let remaining = MAX_ARCHIVE_BYTES - overhead - manifestBytes.length;
  let pixels = 0;

  for (const path of paths.slice(1)) {
    const entry = path === manifest.entry;
    const limit = entry ? SOURCE_BYTES : mediaLimit;

    const tooLarge =
      limit > remaining
        ? archiveTooLarge
        : new PluginRepositoryError(
            422,
            entry ? "Keep the plugin entry within 512 KiB." : "Keep each plugin media file within 4 MiB.",
          );

    const bytes = await revision.readFile(path, Math.min(remaining, limit), tooLarge);
    remaining -= bytes.length;

    if (entry) {
      checkSource(bytes);
    } else {
      const media = verifyPluginAsset(path, bytes);

      if (!media) throw new PluginRepositoryError(422, "Use static PNG images or PCM WAV audio for plugin media.");
      pixels += media.pixels;

      if (pixels > MAX_PACKAGE_PIXELS) {
        throw new PluginRepositoryError(422, "Keep the plugin images within 8 million pixels in total.");
      }
    }

    files.push({ path, bytes });
  }

  const archive = writePluginZip(files);

  if (archive.length > MAX_ARCHIVE_BYTES) throw archiveTooLarge;

  return archive;
}

async function repositoryResponse(request: Request, signal: AbortSignal, fetcher: RepositoryFetch): Promise<Response> {
  const mime = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();

  if (mime !== "application/json") throw new PluginRepositoryError(415, "Send the repository address as JSON.");

  const body = await readBoundedBody(
    request,
    requestBodyLimit,
    signal,
    new PluginRepositoryError(413, "Use a shorter repository request."),
  );

  const { url, previous } = decodeRepositoryJson(input, body, invalidRequest, true);
  const address = parsePluginRepositoryUrl(url);

  if (!address) throw invalidRequest;
  const repository = await resolvePluginRepository(address, fetcher, signal);

  if (previous && previous.repositoryId !== repository.repositoryId) {
    throw new PluginRepositoryError(
      409,
      "This address now points to a different repository. Verify the source before importing again.",
    );
  }

  const revision = await repository.open();

  if (previous?.commit === revision.commit) return new Response(null, { status: 204, headers: noCache });
  const archive = await buildArchive(revision);

  return new Response(archive, {
    headers: {
      ...noCache,
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="canopy-plugin.zip"',
      "x-content-type-options": "nosniff",
      "x-canopy-plugin-repository": repository.url,
      "x-canopy-plugin-repository-id": repository.repositoryId,
      "x-canopy-plugin-commit": revision.commit,
    },
  });
}

export function createPluginRepositoryPost(fetcher: RepositoryFetch) {
  let inFlight = 0;

  return async (request: Request, url: URL): Promise<Response> => {
    try {
      requireSameOrigin(request, url);

      if (inFlight >= maxInFlight) {
        throw new PluginRepositoryError(429, "Canopy is already checking several repositories. Try again shortly.");
      }

      inFlight++;
      const timeout = AbortSignal.timeout(requestTimeout);

      try {
        return await repositoryResponse(request, AbortSignal.any([request.signal, timeout]), fetcher);
      } catch (error) {
        if (timeout.aborted) {
          throw new PluginRepositoryError(504, "The repository took too long to respond. Try again.");
        }

        throw error;
      } finally {
        inFlight--;
      }
    } catch (error) {
      if (error instanceof PluginRepositoryError || isHttpError(error)) {
        const message =
          error instanceof PluginRepositoryError ? error.message : "Open Canopy and retry from this page.";

        return json({ message }, { status: error.status, headers: noCache });
      }

      return json({ message: "Could not read the plugin repository. Try again." }, { status: 500, headers: noCache });
    }
  };
}

export const pluginRepositoryPost = createPluginRepositoryPost((url, init) => fetch(url, init));
