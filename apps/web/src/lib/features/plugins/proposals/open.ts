import type { ui } from "@canopy/contracts";
import { attachmentUrl } from "#lib/features/attachments/preview.ts";
import { settingsOverlay } from "#lib/features/settings/settings-overlay.svelte.ts";
import { PluginImportError } from "../installation/package.ts";
import { pluginInstallations } from "../installation/state.svelte.ts";
import { MAX_ARCHIVE_BYTES } from "../installation/zip.ts";

async function readArchive(attachment: ui.Attachment, signal: AbortSignal) {
  const size = Number(attachment.sizeBytes);

  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARCHIVE_BYTES || !/^[a-f0-9]{64}$/.test(attachment.sha256))
    throw new PluginImportError("This plugin package is invalid. Ask for a new proposal.");

  const response = await fetch(attachmentUrl(attachment, "download"), {
    signal,
    cache: "no-store",
    redirect: "error",
  });

  if (!response.ok || !response.body)
    throw new PluginImportError("Could not load this plugin package. Try again when the gateway is connected.");

  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let offset = 0;

  try {
    for (;;) {
      const result = await reader.read();

      if (result.done) break;

      if (offset + result.value.byteLength > size)
        throw new PluginImportError("The plugin package changed. Ask for a new proposal.");
      bytes.set(result.value, offset);
      offset += result.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  if (offset !== size) throw new PluginImportError("The plugin package did not finish loading. Try again.");

  return new File([bytes], attachment.name, { type: "application/zip" });
}

export async function openPluginProposal(attachment: ui.Attachment, signal: AbortSignal): Promise<void> {
  const context = pluginInstallations.contextVersion;
  const file = await readArchive(attachment, signal);
  signal.throwIfAborted();

  if (context !== pluginInstallations.contextVersion) return;
  const digest = await pluginInstallations.importFile(file, attachment.sha256);
  signal.throwIfAborted();

  if (context === pluginInstallations.contextVersion)
    await settingsOverlay.open(`/settings/plugins?review=${digest}`, false);
}
