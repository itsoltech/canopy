import { NativeModule, requireNativeModule } from "expo";
import { createPinnedTransport, type PinnedEvents, type PinnedNative } from "./pinned-fetch";

declare class PinnedModule extends NativeModule<PinnedEvents> {
  start: PinnedNative["start"];
  cancel: PinnedNative["cancel"];
  reset: PinnedNative["reset"];
  cancelProbe: PinnedNative["cancelProbe"];
  probe: PinnedNative["probe"];
}

/** Binds the bridge-independent transport to the `CanopyPinnedFetch` module of the development build. */
export const pinnedTransport = createPinnedTransport(requireNativeModule<PinnedModule>("CanopyPinnedFetch"));
