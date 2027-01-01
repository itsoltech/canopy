import { NativeModule, requireNativeModule } from "expo";
import { PosterPages, readVideoRequest, type VideoApi, type VideoRequest, type VideoWrite } from "./video-read";

declare class MediaModule extends NativeModule<{ onRequest: (request: VideoRequest) => void }> {
  open(): Promise<{ id: string; url: string }>;
  poster(serverId: string, timeMs: number): Promise<Uint8Array>;
  write(
    serverId: string,
    requestId: string,
    status: number,
    headers: Record<string, string>,
    data: Uint8Array,
    end: boolean,
  ): Promise<void>;
  close(id: string): void;
}

const media = requireNativeModule<MediaModule>("CanopyMediaStream");

class PlayerReadClosed extends Error {}

export function openVideoStream(
  api: VideoApi,
  attachmentId: string,
  signal: AbortSignal,
  onError: () => void,
  poster?: PosterPages,
) {
  return openMediaStream(
    (request, write, lifetime) => readVideoRequest(api, attachmentId, request, write, lifetime, poster),
    signal,
    onError,
    Boolean(poster),
  );
}

/** Neither credentials nor gateway addresses reach the native decoder. */
export async function openMediaStream(
  read: (request: VideoRequest, write: VideoWrite, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  onError: () => void,
  poster = false,
) {
  const server = await media.open();
  const abort = new AbortController();

  const close = () => {
    if (abort.signal.aborted) return;
    abort.abort();
    media.close(server.id);
    subscription.remove();
    signal.removeEventListener("abort", close);
  };

  const subscription = media.addListener("onRequest", (request) => {
    if (request.serverId !== server.id || abort.signal.aborted) return;
    void read(
      request,
      (status, headers, data, end) =>
        media.write(server.id, request.requestId, status, headers, data, end).catch(() => {
          throw new PlayerReadClosed();
        }),
      abort.signal,
    ).catch(async (cause) => {
      // Seeking cancels the previous native request; that is not a playback/network failure.
      if (cause instanceof PlayerReadClosed) return;

      if (!abort.signal.aborted) {
        // Native error strings never expose capability URLs, pairing addresses or tokens.
        if (!poster)
          await media
            .write(server.id, request.requestId, 503, { "Content-Length": "0" }, new Uint8Array(), true)
            .catch(() => {});
        onError();
      }
    });
  });

  signal.addEventListener("abort", close, { once: true });

  if (signal.aborted) {
    close();
    throw new Error("Video stream closed");
  }

  return { id: server.id, uri: server.url, close };
}

export async function extractVideoFrame(api: VideoApi, id: string, timeMs: number, signal: AbortSignal) {
  const failed = new AbortController();
  const lifetime = AbortSignal.any([signal, failed.signal, AbortSignal.timeout(8000)]);
  const stream = await openVideoStream(api, id, lifetime, () => failed.abort(), new PosterPages());

  // Closing a socket stops transfers immediately. A blocked platform decoder may take longer to unwind.
  const cancelled = new Promise<never>((_, reject) => {
    lifetime.addEventListener("abort", () => reject(lifetime.reason), { once: true });
  });

  try {
    lifetime.throwIfAborted();

    return await Promise.race([media.poster(stream.id, timeMs), cancelled]);
  } finally {
    stream.close();
  }
}
