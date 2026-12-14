// Some mobile runtimes provide the URL constructor without the static parse method.
export function parseUrl(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}
