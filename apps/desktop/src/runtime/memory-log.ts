export const MEMORY_LOG_FLAG = "--log-memory";

export function startMemoryLog(sample: () => void): () => void {
  const capture = () => {
    try {
      sample();
    } catch {
      // Resource sampling and a full or unavailable log directory must not interrupt Desktop.
    }
  };

  capture();
  const timer = setInterval(capture, 60_000);
  timer.unref();

  return () => clearInterval(timer);
}
