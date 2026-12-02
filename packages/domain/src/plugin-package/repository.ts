import { Schema } from "effect";

const repositoryPattern = /^https:\/\/(github\.com|gitlab\.com)\/([a-z0-9._-]+(?:\/[a-z0-9._-]+)+)\/?$/iu;

export function parsePluginRepositoryUrl(value: string): URL | undefined {
  const text = value.trim();

  if (text.length > 512) return;
  const match = repositoryPattern.exec(text);

  if (!match?.[1] || !match[2]) return;
  const host = match[1].toLowerCase();
  const path = (host === "github.com" ? match[2].toLowerCase() : match[2]).replace(/\.git$/iu, "");
  const parts = path.split("/");

  if (
    (host === "github.com" && parts.length !== 2) ||
    /\.git$/iu.test(path) ||
    parts.some((part) => !part || part === "-" || part === "." || part === ".." || !/^[a-zA-Z0-9._-]+$/u.test(part))
  )
    return;

  return new URL(`https://${host}/${path}`);
}

export const pluginRepositoryRevision = Schema.Struct({
  repositoryId: Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,19}$/u)),
  commit: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u)),
});

export const pluginRepositorySource = Schema.Struct({
  ...pluginRepositoryRevision.fields,
  url: Schema.String.check(Schema.makeFilter((url) => parsePluginRepositoryUrl(url)?.href === url)),
});

export type PluginRepositorySource = typeof pluginRepositorySource.Type;
