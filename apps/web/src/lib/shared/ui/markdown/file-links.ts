import { getContext, setContext } from "svelte";

/** Opens a file path an agent wrote (features/files): Markdown turns such paths into selectable links. */
export interface FileLinkHandler {
  open(path: string): void;
  copyPath(path: string, kind: "full" | "relative"): void;
  readonly canDownload: boolean;
  download(path: string): void;
  /** Present only when the native file manager can reveal a file on this computer. */
  readonly revealLabel?: string | undefined;
  reveal?(path: string): void;
}

const KEY = Symbol("file-links");

export const provideFileLinks = <H extends FileLinkHandler>(handler: H): H => setContext(KEY, handler);

/** Undefined outside a thread: paths stay plain code. */
export const useFileLinks = (): FileLinkHandler | undefined => getContext<FileLinkHandler | undefined>(KEY);

/** Report only the local links that Markdown actually rendered, including streaming edits. */
type FileObserver = (path: string) => (() => void) | undefined;

const OBSERVER = Symbol("file-observer");
export const observeFileLinks = (observer: FileObserver) => setContext(OBSERVER, observer);
export const useFileObserver = () => getContext<FileObserver | undefined>(OBSERVER);
