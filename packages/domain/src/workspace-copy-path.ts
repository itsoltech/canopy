/** Portable relative paths only; no drive, ADS, traversal, control chars or Windows normalization aliases. */
export function copySafePath(path: string): boolean {
  return (
    Boolean(path) &&
    path.length <= 4096 &&
    !/[\\:]/.test(path) &&
    !Array.from(path).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    path
      .split("/")
      .every(
        (p) =>
          Boolean(p) &&
          p !== "." &&
          p !== ".." &&
          !/[. ]$/.test(p) &&
          !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
      )
  );
}
