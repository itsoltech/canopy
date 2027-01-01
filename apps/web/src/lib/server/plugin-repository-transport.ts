import { discard, readBoundedBody } from "./bounded-body.ts";
import { Schema } from "effect";

const forgeOrigins = {
  GitHub: "https://api.github.com",
  GitLab: "https://gitlab.com",
};

type Forge = keyof typeof forgeOrigins;

export type RepositoryFetch = (url: URL, init: RequestInit) => Promise<Response>;

const metadataLimit = 1024 * 1024;
const requestLimit = 96;
const text = new TextDecoder("utf-8", { fatal: true });

export class PluginRepositoryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function decodeRepositoryJson<T>(
  schema: Schema.Decoder<T>,
  bytes: Uint8Array,
  invalid: PluginRepositoryError,
  strict = false,
): T {
  try {
    return Schema.decodeUnknownSync(schema)(JSON.parse(text.decode(bytes)), {
      onExcessProperty: strict ? "error" : "ignore",
    });
  } catch {
    throw invalid;
  }
}

export class PluginForgeTransport {
  private calls = 0;

  constructor(
    readonly forge: Forge,
    private readonly send: RepositoryFetch,
    private readonly signal: AbortSignal,
  ) {}

  private async read(
    path: string,
    accept: string,
    limit: number,
    missing: PluginRepositoryError,
    tooLarge: PluginRepositoryError,
    origin = forgeOrigins[this.forge],
  ): Promise<Uint8Array<ArrayBuffer>> {
    this.signal.throwIfAborted();

    if (++this.calls > requestLimit) {
      throw new PluginRepositoryError(
        422,
        "Canopy reached the repository lookup limit. Put the plugin files in fewer or smaller directories.",
      );
    }

    try {
      const response = await this.send(new URL(origin + path), {
        signal: this.signal,
        redirect: "manual",
        credentials: "omit",
        headers: {
          accept,
          "cache-control": "no-cache",
          "user-agent": "Canopy",
        },
      });

      if (response.status === 200 && !response.redirected) {
        return await readBoundedBody(response, limit, this.signal, tooLarge);
      }

      discard(response.body);

      if (response.redirected || (response.status >= 300 && response.status < 400)) {
        throw new PluginRepositoryError(409, `The ${this.forge} address moved. Enter the repository's current URL.`);
      }

      const limited =
        response.status === 403 &&
        (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after"));

      if (response.status === 429 || limited) {
        throw new PluginRepositoryError(429, `${this.forge} is limiting public requests. Try again later.`);
      }

      if ([401, 403, 404, 409].includes(response.status)) throw missing;
      throw new PluginRepositoryError(502, `Could not read the repository from ${this.forge}. Try again later.`);
    } catch (error) {
      this.signal.throwIfAborted();

      if (error instanceof PluginRepositoryError) throw error;
      throw new PluginRepositoryError(502, `Could not connect to ${this.forge}. Try again later.`);
    }
  }

  githubFile(path: string, limit: number, missing: PluginRepositoryError, tooLarge: PluginRepositoryError) {
    return this.read(path, "application/octet-stream", limit, missing, tooLarge, "https://raw.githubusercontent.com");
  }

  gitlabBlob(path: string, limit: number, missing: PluginRepositoryError, tooLarge: PluginRepositoryError) {
    return this.read(path, "application/octet-stream", limit, missing, tooLarge);
  }

  async json<T>(path: string, schema: Schema.Decoder<T>, missing: PluginRepositoryError): Promise<T> {
    const tooLarge = new PluginRepositoryError(
      422,
      "The repository metadata is too large. Put the plugin in a smaller repository.",
    );

    const invalid = new PluginRepositoryError(502, `${this.forge} returned invalid repository data. Try again later.`);

    return decodeRepositoryJson(
      schema,
      await this.read(path, "application/json", metadataLimit, missing, tooLarge),
      invalid,
    );
  }
}
