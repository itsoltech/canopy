import { lazy } from "react";
import { TurboModuleRegistry } from "react-native";

/** Older native clients can still trim a passage with the quote editor. */
export const canSelect = TurboModuleRegistry.get("RNCWebViewModule") !== null;

export const PassageSelection = lazy(() => import("./PassageSelection").then((m) => ({ default: m.PassageSelection })));
