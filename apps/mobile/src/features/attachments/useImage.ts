import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { imageCacheKey, ImageReadError, readImage, type ImageSource } from "./image-source";
import { attachmentFailure } from "./failure";
import { useAttachmentConnection } from "./useAttachmentConnection";
import { readVideoPoster } from "./video-poster";

type Source = ImageSource | { kind: "video"; file: ui.Attachment };

/** The pairing owns private immutable files. A mounted image retains only its file URI. */
export function useImage(source: Source, thumbnail = false, enabled = true) {
  const { client, imageCache } = useSession();
  const [retry, setRetry] = useState(0);

  const key =
    source.kind === "local"
      ? source.uri
      : source.kind === "video"
        ? JSON.stringify(["video-frame", source.file.id])
        : imageCacheKey(source, thumbnail);

  const currentSource = useRef(source);
  useLayoutEffect(() => {
    currentSource.current = source;
  }, [source]);
  const cached = () => (source.kind === "local" ? source.uri : (imageCache?.peek(key) ?? ""));
  const [result, setResult] = useState(() => ({ key, cache: imageCache, uri: cached(), error: "" }));
  const local = source.kind === "local" ? source.uri : "";
  const threadId = source.kind === "thread" ? source.threadId : "";
  const file = source.kind === "attachment" || source.kind === "video" ? source.file : undefined;
  const connection = useAttachmentConnection(file?.id ?? threadId);

  useEffect(() => {
    const controller = new AbortController();
    const remote = currentSource.current;

    if (remote.kind !== "local" && client && imageCache && enabled) {
      void imageCache
        .get(
          key,
          async (signal) =>
            remote.kind === "video"
              ? readVideoPoster(client.api, remote.file, signal)
              : (await readImage(client.api, remote, thumbnail, signal)).data,
          controller.signal,
        )
        .then((uri) => {
          if (!controller.signal.aborted) setResult({ key, cache: imageCache, uri, error: "" });
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            setResult({
              key,
              cache: imageCache,
              uri: "",
              error:
                error instanceof ImageReadError
                  ? error.message
                  : attachmentFailure(error, "Could not load the image. Check the connection, then retry."),
            });
        });
    }

    return () => controller.abort();
  }, [client, imageCache, local, key, thumbnail, retry, enabled, connection]);

  return {
    ...(result.key === key && result.cache === imageCache ? result : { uri: cached(), error: "" }),
    retry: () => {
      const cleared = source.kind === "local" || !imageCache ? Promise.resolve() : imageCache.invalidate(key);

      void cleared
        .then(() => {
          setResult({ key, cache: imageCache, uri: "", error: "" });
          setRetry((n) => n + 1);
        })
        .catch(() =>
          setResult({
            key,
            cache: imageCache,
            uri: "",
            error: "Could not load the image. Check the connection, then retry.",
          }),
        );
    },
  };
}
