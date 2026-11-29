import { z } from "zod";
import { downloadBytes, openDownload, type RegistryDownload } from "../acp-registry/download.ts";

export const releaseVersion = z
  .string()
  .max(64)
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

/** All callers supply a fixed publisher URL; the downloader validates redirects and bounds the body. */
export async function publisherJson<T>(
  url: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  limit = 256 * 1024,
  open: RegistryDownload = openDownload,
): Promise<T> {
  const chunks: Uint8Array[] = [];

  for await (const chunk of downloadBytes(open, url, limit, signal)) chunks.push(chunk);

  return schema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

export async function latestNpm(name: string, signal: AbortSignal, open: RegistryDownload) {
  const url = `https://registry.npmjs.org/-/package/${name}/dist-tags`;

  return (await publisherJson(url, z.object({ latest: releaseVersion }), signal, undefined, open)).latest;
}
