import { DraftPlacement } from "./DraftPlacement";
import { ReviewLinks } from "../trackers/review-links";
import { Directory, File, Paths } from "expo-file-system";
import { requireNativeModule } from "expo";
import { Platform } from "react-native";
import * as Crypto from "expo-crypto";
import { ComposerLocalStore, composerTargetKey } from "@canopy/domain/composer-drafts";
import { fromJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { DeviceSession } from "../../storage/session";
import { MobileDrafts } from "./store";

/** Documents survive cache eviction. Pairing ID and certificate isolate gateways and owners. */
export async function prepareMobileDrafts(session: DeviceSession | null) {
  const directory =
    Platform.OS === "ios"
      ? new Directory(
          requireNativeModule<{ prepareDraftDirectory(): string }>("CanopyFileIntake").prepareDraftDirectory(),
        )
      : new Directory(Paths.document, "composer-drafts-v1");

  directory.create({ idempotent: true, intermediates: true });
  const scope = session ? `${session.deviceId}-${session.fingerprint}` : "";

  if (scope && !/^[a-f0-9-]+$/.test(scope)) throw new Error("Invalid draft pairing");

  for (const entry of directory.list()) if (entry.name !== `${scope}.json` && entry.name !== scope) entry.delete();

  if (!session) return null;
  const file = new File(directory, `${scope}.json`);
  const records = new Directory(directory, scope);
  records.create({ idempotent: true });

  const local = new ComposerLocalStore(
    async (key, raw) => {
      const name = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key);
      const destination = new File(records, `${name}.json`);

      if (raw === null) {
        if (destination.exists) destination.delete();

        return;
      }

      const pending = new File(records, `${name}.pending`);
      await pending.write(raw);
      await pending.move(destination, { overwrite: true });
    },
    () => Crypto.randomUUID(),
  );

  const files = records.list();
  const placement = new DraftPlacement(new File(records, "new-thread-place"));
  const restoredPlacement = files.some((entry) => entry.name === "new-thread-place") ? placement.restore() : undefined;
  const reviewLinks = new ReviewLinks(new File(records, "review-links"));
  const restored = files.some((entry) => entry.name === "review-links") ? reviewLinks.restore() : undefined;
  const recordFiles = files.filter((record): record is File => record instanceof File && record.name.endsWith(".json"));

  const readResults = await Promise.all(
    recordFiles.map(async (record) => {
      try {
        return { record, raw: await record.text() };
      } catch {
        return { record, raw: undefined };
      }
    }),
  );

  for (const { record, raw } of readResults) {
    if (raw === undefined) {
      local.error = "Could not restore a draft. Start a new draft.";
      continue;
    }

    try {
      const entry = fromJsonString(ui.LocalComposerDraftSchema, raw);

      if (entry.draft?.target && local.receive(composerTargetKey(entry.draft.target), raw) === "expired") {
        if (record.exists) record.delete();
      }
    } catch {
      local.error = "Could not restore a draft. Start a new draft.";
    }
  }

  if (file.exists) await local.migrate(await file.text(), { removeSource: () => file.delete() });
  const previousTarget = local.restoreNewThreadDraft();

  if (previousTarget && (await local.checkpoint())) local.remove(previousTarget);

  await restored;
  await restoredPlacement;

  return new MobileDrafts(local, session.deviceId, session.deviceName, reviewLinks, placement);
}
