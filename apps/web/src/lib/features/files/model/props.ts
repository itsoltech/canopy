import type { ClassValue } from "svelte/elements";
import type { ModelView } from "@canopy/domain/model-view";
import type { ModelFile, ModelTarget } from "./load.ts";
import type { Format } from "./geometry.ts";

export type PreviewProps<F extends Format = Format> = {
  change?: ModelView | undefined;
  target: ModelTarget;
  file: ModelFile;
  src: string;
  format: F;
  draft?: string | undefined;
  inline?: boolean;
  command?: ModelView | undefined;
  onpanel?: (() => void) | undefined;
  class?: ClassValue;
};
