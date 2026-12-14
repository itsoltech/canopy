import { canonicalReleaseManifestUrl, RELEASE_API_URL } from "@canopy/domain/release/catalog";
import { UPDATE_PROTOCOL, workerLinkCompatible } from "@canopy/domain/release/protocol";
import { releaseChannel } from "@canopy/domain/release/version";
import { ReleaseSource, releaseAsset, type ReleaseSourceOptions } from "@canopy/updater/release";
import { Schema } from "effect";
import { PUBLISHER_MANIFEST_KEYS } from "../../../../../packages/updater/src/manifest-signature.ts";
import { InvalidError } from "../../errors.ts";

const binary = "canopy-worker-linux-x64";

const release = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Literal(false),
  assets: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      browser_download_url: Schema.String,
      digest: Schema.optional(Schema.NullOr(Schema.String)),
      size: Schema.optional(Schema.Number),
      state: Schema.optional(Schema.String),
    }),
  ),
});

function target(gateway: string, env: NodeJS.ProcessEnv) {
  const override = env["CANOPY_BOAT_WORKER_VERSION"];
  const pin = env["CANOPY_BOAT_WORKER_SHA256"];
  const version = override ?? gateway;
  const dev = releaseChannel(gateway) === "development";

  if (dev && (!override || !pin))
    throw new InvalidError("Set CANOPY_BOAT_WORKER_VERSION and CANOPY_BOAT_WORKER_SHA256 on the development gateway.");

  if (!dev && version !== gateway) throw new InvalidError("Use the gateway’s release version for the Boat worker.");

  if (!/^\d+\.\d+\.\d+(?:-(?:nightly|beta)\.\d+)?$/.test(version) || (pin !== undefined && !/^[a-f\d]{64}$/i.test(pin)))
    throw new InvalidError("Check the Boat worker release version and SHA-256 on the gateway.");

  return { version, pin: pin?.toLowerCase() };
}

/** GitHub reports the digest verified by release publication. Check it alongside the
 * updater manifest, and require an Ed25519 signature as soon as the updater pins keys. */
export async function boatWorkerRelease(
  gateway: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
  {
    fetch: read = fetch,
    trustedManifestKeys = PUBLISHER_MANIFEST_KEYS,
  }: Pick<ReleaseSourceOptions, "fetch" | "trustedManifestKeys"> = {},
) {
  const { version, pin } = target(gateway, env);
  const tag = "v" + version;
  const api = RELEASE_API_URL + "/releases/tags/" + tag;
  const url = new URL(binary, canonicalReleaseManifestUrl(tag)).href;
  const timeout = AbortSignal.timeout(20_000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const source = new ReleaseSource({
    indexUrl: false,
    trustedManifestKeys,
    requireSignature: trustedManifestKeys.size > 0,
    fetch(input, init) {
      const location = new URL(String(input));

      if (
        location.href !== api &&
        ![
          "https://github.com",
          "https://release-assets.githubusercontent.com",
          "https://objects.githubusercontent.com",
        ].includes(location.origin)
      )
        throw new Error("Unexpected release origin.");

      return read(input, {
        ...init,
        credentials: "omit",
        signal: deadline,
        redirect: location.href === api ? "error" : "manual",
      });
    },
  });

  try {
    // The catalog caches the exact tag response, so version() reuses the same metadata.
    const data = Schema.decodeUnknownSync(Schema.fromJsonString(release))(await source.catalog.http.text(api));
    const assets = data.assets.filter((asset) => asset.name === binary);
    const published = assets[0];

    if (
      data.tag_name !== tag ||
      assets.length !== 1 ||
      published?.state !== "uploaded" ||
      published.browser_download_url !== url
    )
      throw new Error("Missing published worker.");

    const manifest = await source.version(version);
    const asset = releaseAsset(manifest, "worker", "linux", "x64");
    const sha256 = asset.sha256.toLowerCase();
    const protocol = manifest.protocol.worker_link;

    if (
      !workerLinkCompatible(protocol, protocol) ||
      manifest.protocol.update !== UPDATE_PROTOCOL ||
      asset.url !== url ||
      asset.size !== published.size ||
      published.digest !== "sha256:" + sha256 ||
      (pin !== undefined && pin !== sha256)
    )
      throw new Error("Incompatible or unverified worker.");

    return { version, url, sha256 };
  } catch {
    signal?.throwIfAborted();
    throw new InvalidError(
      "Canopy couldn’t verify the Linux worker. Check access to GitHub Releases and the gateway’s Boat worker settings.",
    );
  }
}
