import { createHash } from "node:crypto";
import { Schema } from "effect";
import { parsePluginRepositoryUrl, pluginRepositoryRevision } from "@canopy/domain/plugin-package";
import { PluginForgeTransport, PluginRepositoryError, type RepositoryFetch } from "./plugin-repository-transport.ts";

const positiveId = Schema.Int.check(Schema.isGreaterThan(0));
const objectId = pluginRepositoryRevision.fields.commit;
const githubRepo = Schema.Struct({ id: positiveId, private: Schema.Boolean, full_name: Schema.String });
const githubHead = Schema.Struct({ sha: objectId, commit: Schema.Struct({ tree: Schema.Struct({ sha: objectId }) }) });

const githubTree = Schema.Struct({
  truncated: Schema.Boolean,
  tree: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      type: Schema.String,
      mode: Schema.String,
      sha: objectId,
    }),
  ),
});

const gitlabProject = Schema.Struct({ id: positiveId, visibility: Schema.String, path_with_namespace: Schema.String });
const gitlabHead = Schema.Struct({ id: objectId });

const gitlabTree = Schema.Array(
  Schema.Struct({
    path: Schema.String,
    type: Schema.String,
    mode: Schema.String,
    id: objectId,
  }),
).check(Schema.isMaxLength(100));

const repositoryUnavailable = new PluginRepositoryError(404, "Open a public repository and use its current HTTPS URL.");
const headUnavailable = new PluginRepositoryError(422, "Publish the plugin on the repository's default branch.");

const directoryTooLarge = new PluginRepositoryError(
  422,
  "A repository directory contains too many entries. Move unrelated files out of the plugin's directories.",
);

interface TreeEntry {
  path: string;
  type: string;
  mode: string;
  sha: string;
}

interface ForgeRepository {
  url: string;
  repositoryId: string;
  open(): Promise<PluginRepositoryRevision>;
}

export interface PluginRepositoryRevision {
  commit: string;
  readFile(path: string, limit: number, tooLarge: PluginRepositoryError): Promise<Uint8Array<ArrayBuffer>>;
}

class PluginRepositoryTree {
  private readonly directories = new Map<string, ReadonlyMap<string, TreeEntry>>();

  constructor(
    private readonly root: string,
    private readonly list: (key: string, directory: string) => Promise<readonly TreeEntry[]>,
  ) {}

  async file(path: string, missing: PluginRepositoryError): Promise<string> {
    const segments = path.split("/");
    let key = this.root;

    for (const [index, segment] of segments.entries()) {
      const directory = segments.slice(0, index).join("/");
      const full = segments.slice(0, index + 1).join("/");
      const entries = await this.directory(key, directory);
      const entry = entries.get(segment);

      if (!entry) throw missing;

      if (index === segments.length - 1) {
        if (entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755")) return entry.sha;
      } else if (entry.type === "tree" && entry.mode === "040000") {
        key = entry.sha;
        continue;
      }

      throw new PluginRepositoryError(422, `Publish "${full}" as a regular repository file or directory.`);
    }

    throw missing;
  }

  private async directory(key: string, directory: string): Promise<ReadonlyMap<string, TreeEntry>> {
    const cached = this.directories.get(key);

    if (cached) return cached;
    const entries = new Map((await this.list(key, directory)).map((entry) => [entry.path, entry]));
    this.directories.set(key, entries);

    // Keep the root and a small set of subdirectories. Large trees never accumulate for the full import.
    if (this.directories.size > 4) {
      const oldestSubdirectory = this.directories.keys().drop(1).next().value;

      if (oldestSubdirectory !== undefined) this.directories.delete(oldestSubdirectory);
    }

    return entries;
  }
}

function canonicalAddress(requested: URL, name: string): string {
  const resolved = parsePluginRepositoryUrl(`https://${requested.hostname}/${name}`);

  if (!resolved || resolved.pathname.toLowerCase() !== requested.pathname.toLowerCase()) {
    throw new PluginRepositoryError(409, "The repository address changed. Enter its current HTTPS URL.");
  }

  return resolved.href;
}

function readRevision(
  commit: string,
  tree: PluginRepositoryTree,
  blob: (
    path: string,
    sha: string,
    limit: number,
    missing: PluginRepositoryError,
    tooLarge: PluginRepositoryError,
  ) => Promise<Uint8Array<ArrayBuffer>>,
): PluginRepositoryRevision {
  return {
    commit,
    async readFile(path, limit, tooLarge) {
      const missing = new PluginRepositoryError(422, `Publish "${path}" on the repository's default branch.`);
      const sha = await tree.file(path, missing);
      const bytes = await blob(path, sha, limit, missing, tooLarge);
      const hash = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

      if (hash !== sha) {
        throw new PluginRepositoryError(
          502,
          "The downloaded file did not match the repository commit. Try again later.",
        );
      }

      return bytes;
    },
  };
}

async function githubRepository(url: URL, fetcher: RepositoryFetch, signal: AbortSignal): Promise<ForgeRepository> {
  const transport = new PluginForgeTransport("GitHub", fetcher, signal);
  const info = await transport.json(`/repos${url.pathname}`, githubRepo, repositoryUnavailable);

  if (info.private) throw repositoryUnavailable;
  const repositoryId = String(info.id);
  const path = `/repositories/${repositoryId}`;

  const canonical = canonicalAddress(url, info.full_name);
  const repositoryPath = new URL(canonical).pathname;

  return {
    url: canonical,
    repositoryId,
    async open() {
      const head = await transport.json(`${path}/commits/HEAD`, githubHead, headUnavailable);

      const tree = new PluginRepositoryTree(head.commit.tree.sha, async (sha) => {
        const listing = await transport.json(`${path}/git/trees/${sha}`, githubTree, headUnavailable);

        if (listing.truncated) throw directoryTooLarge;

        return listing.tree;
      });

      return readRevision(head.sha, tree, (file, _, limit, missing, tooLarge) => {
        const segments = file.split("/").map(encodeURIComponent).join("/");

        // The raw host avoids the anonymous REST quota. The numeric repository's tree still authenticates the bytes.
        return transport.githubFile(`${repositoryPath}/${head.sha}/${segments}`, limit, missing, tooLarge);
      });
    },
  };
}

async function listGitLabDirectory(
  transport: PluginForgeTransport,
  treeEndpoint: string,
  commit: string,
  directory: string,
): Promise<TreeEntry[]> {
  const entries: TreeEntry[] = [];
  const query = new URLSearchParams({ ref: commit, path: directory, per_page: "100" });
  const prefix = directory ? `${directory}/` : "";

  for (let page = 1; page <= 10; page++) {
    query.set("page", String(page));
    const listing = await transport.json(`${treeEndpoint}?${query}`, gitlabTree, headUnavailable);

    for (const { path, id, type, mode } of listing) {
      const name = path.slice(prefix.length);

      if (path.startsWith(prefix) && name && !name.includes("/")) entries.push({ path: name, sha: id, type, mode });
    }

    if (listing.length < 100) return entries;
  }

  throw directoryTooLarge;
}

async function gitlabRepository(url: URL, fetcher: RepositoryFetch, signal: AbortSignal): Promise<ForgeRepository> {
  const transport = new PluginForgeTransport("GitLab", fetcher, signal);
  const project = encodeURIComponent(url.pathname.slice(1));
  const info = await transport.json(`/api/v4/projects/${project}`, gitlabProject, repositoryUnavailable);

  if (info.visibility !== "public") throw repositoryUnavailable;
  const repositoryId = String(info.id);
  const path = `/api/v4/projects/${repositoryId}/repository`;

  return {
    url: canonicalAddress(url, info.path_with_namespace),
    repositoryId,
    async open() {
      const head = await transport.json(`${path}/commits/HEAD`, gitlabHead, headUnavailable);

      const tree = new PluginRepositoryTree("", (_, directory) =>
        listGitLabDirectory(transport, `${path}/tree`, head.id, directory),
      );

      return readRevision(head.id, tree, (_, sha, limit, missing, tooLarge) =>
        transport.gitlabBlob(`${path}/blobs/${sha}/raw`, limit, missing, tooLarge),
      );
    },
  };
}

export function resolvePluginRepository(
  url: URL,
  fetcher: RepositoryFetch,
  signal: AbortSignal,
): Promise<ForgeRepository> {
  return url.hostname === "github.com"
    ? githubRepository(url, fetcher, signal)
    : gitlabRepository(url, fetcher, signal);
}
