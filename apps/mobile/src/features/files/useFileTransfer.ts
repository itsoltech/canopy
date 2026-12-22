import { useEffect, useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
import { useSession } from "../../state/session";
import { toast } from "../../ui/Toast";
import { FileChanged } from "./file-ranges";
import {
  type DownloadFile,
  downloadFile,
  prepareFile,
  previewable,
  previewFile,
  release,
  StorageFull,
} from "./local-file";

type Copy = Awaited<ReturnType<typeof prepareFile>>;

export type FileTransfer = ReturnType<typeof useFileTransfer>;

function failure(error?: Error) {
  if (error instanceof StorageFull) return "There isn’t enough space on this device. Free up space and try again.";

  if (error instanceof FileChanged || (error instanceof ConnectError && error.code === Code.Aborted))
    return "The file changed. Reopen it and try again.";

  if (error instanceof ConnectError) {
    if (error.code === Code.Unimplemented) return "Update Canopy on the computer that holds this file, then try again.";

    if (error.code === Code.PermissionDenied || error.code === Code.Unauthenticated)
      return "File access ended. Reopen the thread to check access.";

    return "Could not download the file. Check your connection and try again.";
  }

  return "Could not save the file. Check the available space and try again.";
}

export function useFileTransfer(file?: DownloadFile, target?: WorkspaceFileTarget) {
  const { client } = useSession();
  const active = useRef<AbortController | null>(null);
  const preview = useRef<Copy | null>(null);
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const canPreview = !unavailable && Boolean(file && previewable(file));

  useEffect(() => {
    setProgress(undefined);
    setError("");
    setUnavailable(false);

    return () => {
      active.current?.abort();
      active.current = null;

      if (preview.current) release(preview.current.directory);
      preview.current = null;
    };
  }, [file, target, client]);

  async function start(action: "preview" | "download") {
    if (!client || !file || active.current || (action === "preview" && !canPreview)) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setProgress(0);
    setError("");
    let copy = preview.current;
    preview.current = null;

    try {
      if (!copy?.local.exists) {
        if (copy) {
          release(copy.directory);
          copy = null;
        }

        copy = await prepareFile(client.api, file, target, signal, (value) => {
          if (!signal.aborted) setProgress(value);
        });
      }

      signal.throwIfAborted();
      setProgress(100);

      if (action === "preview") {
        const opened = await previewFile(copy.local, file.mimeType, signal);
        signal.throwIfAborted();
        // Native preview resolves on presentation. Keep its file alive until the document closes.
        preview.current = copy;

        if (!opened) {
          setUnavailable(true);
          setError("No app can preview this file. Download it to open it elsewhere.");
        }
      } else {
        const saved = await downloadFile(copy.local, file.mimeType);

        if (saved && !signal.aborted) toast("File saved");
      }
    } catch (cause) {
      if (!signal.aborted)
        setError(
          action === "preview" && copy
            ? "Could not open the preview. Download the file instead."
            : failure(cause instanceof Error ? cause : undefined),
        );
    } finally {
      if (copy && preview.current !== copy) release(copy.directory);

      if (active.current === controller) {
        active.current = null;
        setProgress(undefined);
      }
    }
  }

  return {
    busy: progress !== undefined,
    disabled: !file || !client || progress !== undefined,
    error,
    progress,
    cancel: () => active.current?.abort(),
    download: () => void start("download"),
    preview: canPreview ? () => void start("preview") : undefined,
  };
}
