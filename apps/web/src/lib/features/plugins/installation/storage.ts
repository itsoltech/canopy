import { pluginRepositorySource } from "@canopy/domain/plugin-package";
import { Effect, Schema } from "effect";
import { StoredSettings, StoredWidgetPlacement } from "../settings/preferences.ts";
import { MAX_ARCHIVE_BYTES } from "./zip.ts";

const databaseName = "canopy-frontend-plugins";
const storeName = "installations";
const maxArchives = 12;
const maxStorageBytes = 32 * 1024 * 1024;
export const MAX_ACTIVE_PLUGINS = 4;
const Digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));

const StoredPackage = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(100)),
  digest: Digest,
  filename: Schema.String.check(Schema.isMaxLength(240)),
  archive: Schema.instanceOf(Blob).check(Schema.makeFilter((blob) => blob.size <= MAX_ARCHIVE_BYTES)),
  // Early records saved only an enabled flag. Require a new explicit approval for those archives.
  approvedAt: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  settings: Schema.optionalKey(StoredSettings),
  widgetPlacement: Schema.optionalKey(StoredWidgetPlacement),
  repository: Schema.optionalKey(pluginRepositorySource),
});

const StoredProfile = Schema.Struct({
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  packages: Schema.Array(StoredPackage).check(
    Schema.isMaxLength(maxArchives),
    Schema.makeFilter((packages) => {
      const digests = new Set(packages.map((item) => item.digest));
      const enabled = packages.filter((item) => item.approvedAt !== null);

      return (
        digests.size === packages.length &&
        enabled.length <= MAX_ACTIVE_PLUGINS &&
        new Set(enabled.map((item) => item.id)).size === enabled.length &&
        packages.reduce((sum, item) => sum + item.archive.size, 0) <= maxStorageBytes
      );
    }),
  ),
}).check(
  Schema.makeFilter(({ revision, packages }) => {
    return packages.every(({ approvedAt }) => approvedAt === null || approvedAt <= revision);
  }),
);

const decodeProfile = Schema.decodeUnknownSync(Schema.UndefinedOr(StoredProfile));

export type StoredPackage = typeof StoredPackage.Type;

export type StoredProfile = typeof StoredProfile.Type;

export type PluginStorageChange = "approval" | "preferences" | "repository";

const emptyProfile: StoredProfile = { revision: 0, packages: [] };

export function openPluginStorage(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName);
    };

    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };

    request.onerror = () => reject(new Error("Could not open plugin storage"));
  });
}

export function readPluginStorage(database: IDBDatabase, scope: string): Promise<StoredProfile> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).get(scope);
    transaction.onabort = () => reject(new Error("Could not read plugin storage"));
    transaction.oncomplete = () => {
      try {
        resolve(decodeProfile(request.result) ?? emptyProfile);
      } catch (error) {
        reject(error);
      }
    };
  });
}

export function updatePluginStorage(
  database: IDBDatabase,
  scope: string,
  update: (profile: StoredProfile) => readonly StoredPackage[],
  kind: PluginStorageChange = "approval",
): Promise<StoredProfile> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readwrite", { durability: "strict" });
    const store = transaction.objectStore(storeName);
    const request = store.get(scope);
    let result: StoredProfile | undefined;
    transaction.onabort = () => reject(new Error("Could not write plugin storage"));
    transaction.oncomplete = () => {
      if (result) resolve(result);
      else reject(new Error("Could not write plugin storage"));
    };

    request.onsuccess = () => {
      try {
        const profile = decodeProfile(request.result) ?? emptyProfile;
        const packages = update(profile);

        if (packages === profile.packages) {
          result = profile;

          return;
        }

        // Preference and source-only writes leave open approval reviews valid.
        result = { revision: kind === "approval" ? profile.revision + 1 : profile.revision, packages };
        store.put(result, scope);
      } catch (error) {
        reject(error);
        transaction.abort();
      }
    };
  });
}

export function storageCanFit(profile: StoredProfile, archive: Blob): boolean {
  return (
    profile.packages.length < maxArchives &&
    profile.packages.reduce((sum, item) => sum + item.archive.size, archive.size) <= maxStorageBytes
  );
}
