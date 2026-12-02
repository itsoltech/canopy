import { pluginRepositorySource, type PluginRepositorySource } from "@canopy/domain/plugin-package";
import { Result, Schema } from "effect";
import { bodyJson } from "#lib/shared/json.ts";
import { PluginImportError, readPluginPackage } from "./package.ts";
import { MAX_ARCHIVE_BYTES } from "./zip.ts";

const requestFailed = "Could not load the plugin repository. Check the URL and try again.";
const invalidArchive = "The repository did not return a valid plugin ZIP. Check the repository and try again.";
const decodeSource = Schema.decodeUnknownResult(pluginRepositorySource);
const decodeError = Schema.decodeUnknownResult(Schema.Struct({ message: Schema.NonEmptyString }));

async function readArchive(response: Response): Promise<Blob> {
  if (!response.body) throw new PluginImportError(invalidArchive);

  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) break;
      size += value.byteLength;

      if (size > MAX_ARCHIVE_BYTES)
        throw new PluginImportError("The repository plugin ZIP exceeds 8 MB. Reduce the package size and try again.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  if (size === 0) throw new PluginImportError(invalidArchive);

  return new Blob(chunks, { type: "application/zip" });
}

export async function fetchPluginRepository(url: string, previous?: PluginRepositorySource) {
  const body = previous ? { url, previous: { repositoryId: previous.repositoryId, commit: previous.commit } } : { url };

  try {
    const response = await fetch("/api/plugin-repositories", {
      method: "POST",
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json", "x-requested-with": "canopy" },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const error = decodeError(await bodyJson(response).catch(() => undefined));
      throw new PluginImportError(Result.isSuccess(error) ? error.success.message : requestFailed);
    }

    if (response.status === 204 && previous) return undefined;

    const decoded = decodeSource({
      url: response.headers.get("x-canopy-plugin-repository"),
      repositoryId: response.headers.get("x-canopy-plugin-repository-id"),
      commit: response.headers.get("x-canopy-plugin-commit"),
    });

    if (response.status !== 200 || Result.isFailure(decoded)) throw new PluginImportError(invalidArchive);
    const repository = decoded.success;

    if (previous && (previous.repositoryId !== repository.repositoryId || previous.url !== repository.url)) {
      throw new PluginImportError("The URL now points to a different repository. Check the original repository URL.");
    }

    const archive = await readArchive(response);
    const plugin = await readPluginPackage(archive);

    return { repository, archive, plugin };
  } catch (error) {
    if (error instanceof PluginImportError) throw error;
    throw new PluginImportError(requestFailed);
  }
}
