// Startup and shutdown include operations outside the Worker message loop.
export function untilAbort<A>(work: Promise<A>, signal: AbortSignal): Promise<A> {
  const wait = Promise.withResolvers<A>();
  const stop = () => wait.reject(signal.reason);
  signal.addEventListener("abort", stop, { once: true });

  if (signal.aborted) stop();
  void work.then(wait.resolve, wait.reject);

  return wait.promise.finally(() => signal.removeEventListener("abort", stop));
}
