import { useEffect, useMemo } from "react";
import { File, Paths } from "expo-file-system";
import { Code, ConnectError } from "@connectrpc/connect";
import { WorkspaceStore } from "@canopy/domain/workspace";
import { WorkspaceFileConflict, WorkspaceAccessRevoked } from "@canopy/domain/workspace-file";
import { clearHighlights } from "./highlight-cache";
import type { routedMobileClient } from "../../api/routes";
import type { DeviceSession } from "../../storage/session";

const metadataFile = (scope: string) =>
  new File(Paths.document, `canopy.workspace.v1.${encodeURIComponent(scope)}.json`);

const WORKSPACE_SAVE_DEBOUNCE_MS = 300;

/** Read workspace metadata asynchronously off the JS thread during session preparation. */
export async function prepareWorkspaceMetadata(session: DeviceSession | null): Promise<string | null> {
  if (!session) return null;

  try {
    const file = metadataFile(`${session.fingerprint}.${session.deviceId}`);

    return file.exists ? await file.text() : null;
  } catch {
    return null;
  }
}

/** Pairing-scoped metadata. Contents and drafts never enter the filesystem or transcript cache. */
export function useWorkspaceStore(
  client: ReturnType<typeof routedMobileClient> | null,
  session: DeviceSession | null,
  initialMetadata: string | null = null,
) {
  const scope = session ? `${session.fingerprint}.${session.deviceId}` : "unpaired";

  const store = useMemo(
    () =>
      new WorkspaceStore(
        {
          async watchFiles(request, signal, receive) {
            if (!client) return;

            await fileMutation(async () => {
              for await (const update of client.api.watchThreadFiles(request, { signal, timeoutMs: 0 }))
                receive(update);
            });
          },
          async listDirectory(request, signal) {
            if (!client) throw new Error("This phone is not paired. Pair it, then reopen Files.");

            try {
              return await fileMutation(() => client.api.listThreadDirectory(request, { signal, timeoutMs: 12_000 }));
            } catch (cause) {
              if (cause instanceof WorkspaceAccessRevoked) throw cause;
              const error = ConnectError.from(cause);
              throw new Error(
                error.code === Code.Unimplemented ? "Update Canopy on your gateway to browse files." : error.rawMessage,
              );
            }
          },
          async read(target, path, hash, signal) {
            if (!client) throw new Error("This phone is not paired. Pair it, then reopen the file.");

            return fileMutation(() =>
              client.api.readThreadFile(
                { threadId: target.threadId, itemId: target.itemId ?? "", path, expectedSha256: hash },
                { signal, timeoutMs: 40_000 },
              ),
            );
          },
          async write(target, path, text, hash, root) {
            if (!client) throw new Error("This phone is not paired. Pair it, then reopen the file.");

            return fileMutation(() =>
              client.api.writeThreadFile(
                {
                  threadId: target.threadId,
                  path,
                  content: new TextEncoder().encode(text),
                  expectedSha256: hash,
                  expectedRootIdentity: root ?? "",
                },
                { timeoutMs: 40_000 },
              ),
            );
          },
          async remove(target, path, hash, root) {
            if (!client) throw new Error("This phone is not paired. Pair it, then reopen the file.");
            await fileMutation(() =>
              client.api.deleteThreadFile(
                { threadId: target.threadId, path, expectedSha256: hash, expectedRootIdentity: root ?? "" },
                { timeoutMs: 40_000 },
              ),
            );
          },
        },
        8 * 1024 * 1024,
      ),
    [client],
  );

  useEffect(() => {
    if (!client) return;
    const file = metadataFile(scope);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pendingRaw: string | undefined;
    let writing: Promise<void> = Promise.resolve();
    let created = file.exists;

    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      const raw = pendingRaw;
      pendingRaw = undefined;

      if (raw === undefined) return;
      writing = writing
        .then(async () => {
          if (!created) {
            if (!file.exists) file.create();
            created = true;
          }

          await file.write(raw);
        })
        .catch(() => {
          for (const view of store.views.values())
            view.error = "Tab state could not be saved. Check device storage, then retry.";
        });
    };

    try {
      store.connect(initialMetadata, (raw) => {
        pendingRaw = raw;
        clearTimeout(timer);
        timer = setTimeout(flush, WORKSPACE_SAVE_DEBOUNCE_MS);
      });
    } catch {
      store.connect(null, () => {});
    }

    const release = store.watchFiles((change) => {
      if (!change || change.revoked) clearHighlights(client);
    });

    return () => {
      flush();
      store.clear();
      release();
    };
  }, [client, store, scope, initialMetadata]);

  return store;
}

async function fileMutation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    const error = ConnectError.from(cause);

    if (error.code === Code.PermissionDenied || error.code === Code.Unauthenticated || error.code === Code.NotFound)
      throw new WorkspaceAccessRevoked("File access ended. Reopen the thread to check access.");

    if (error.code === Code.Aborted) throw new WorkspaceFileConflict(error.rawMessage);
    throw cause;
  }
}

export function forgetWorkspace(session: DeviceSession | null): void {
  const scope = session ? `${session.fingerprint}.${session.deviceId}` : "unpaired";
  const file = metadataFile(scope);

  if (file.exists) file.delete();
}
