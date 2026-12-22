export function discard(body: ReadableStream | null): void {
  if (body && !body.locked) void body.cancel().catch(() => undefined);
}

export async function readBoundedBody(
  response: Request | Response,
  limit: number,
  signal: AbortSignal,
  tooLarge: Error,
): Promise<Uint8Array<ArrayBuffer>> {
  const upstream = response instanceof Response;
  const { body } = response;

  if (Number(response.headers.get("content-length")) > limit) {
    if (upstream) discard(body);
    throw tooLarge;
  }

  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  // Cancelling adapter-node's inbound stream destroys the socket. Let it drain after writing the response.
  const abort = upstream ? cancel : () => reader.releaseLock();
  signal.addEventListener("abort", abort, { once: true });
  let bytes = new Uint8Array(Math.min(4096, limit));
  let used = 0;

  try {
    signal.throwIfAborted();

    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();

      if (done) return bytes.subarray(0, used);
      const next = used + value.byteLength;

      if (next > limit) throw tooLarge;

      if (next > bytes.length) {
        const expanded = new Uint8Array(Math.min(limit, Math.max(next, bytes.length * 2)));
        expanded.set(bytes);
        bytes = expanded;
      }

      bytes.set(value, used);
      used = next;
    }
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);

    if (upstream) cancel();
    reader.releaseLock();
  }
}
