import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { MAX_ATTACHMENT_FILE_BYTES } from "@canopy/domain";
import { useSession } from "../../state/session";
import { exportFile } from "./export-file";
import { attachmentFailure } from "./failure";

export function useMediaExport(file: ui.Attachment, audio: boolean) {
  const medium = audio ? "audio" : "video";
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!client || busy) return;
    setBusy(true);
    setError("");

    try {
      const response = await client.api.getAttachment({ attachmentId: file.id });

      if (response.data.length > MAX_ATTACHMENT_FILE_BYTES) throw new Error("File exceeds the viewing limit");
      await exportFile(file.name, response.data, response.mimeType);
    } catch (cause) {
      setError(attachmentFailure(cause, `Could not export the ${medium}. Check the connection, then retry.`));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, save, disabled: !client, medium };
}
