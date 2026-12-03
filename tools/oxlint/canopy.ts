import { definePlugin } from "@oxlint/plugins";
import { noCrossAppImports } from "./app-boundaries.ts";
import { noRawRuntime } from "./gateway.ts";
import { noUiImports } from "./ui-boundaries.ts";

export default definePlugin({
  meta: { name: "canopy" },
  rules: { "no-cross-app-imports": noCrossAppImports, "no-raw-runtime": noRawRuntime, "no-ui-imports": noUiImports },
});
