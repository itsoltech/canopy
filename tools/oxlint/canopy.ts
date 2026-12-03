import { definePlugin } from "@oxlint/plugins";
import { noCrossAppImports } from "./app-boundaries.ts";
import { noRawRuntime, noSqlInCoreApi, noStoreUpwardImports } from "./gateway.ts";
import { noClientStateImports, noUiImports } from "./ui-boundaries.ts";

export default definePlugin({
  meta: { name: "canopy" },
  rules: {
    "no-client-state-imports": noClientStateImports,
    "no-cross-app-imports": noCrossAppImports,
    "no-raw-runtime": noRawRuntime,
    "no-sql-in-core-api": noSqlInCoreApi,
    "no-store-upward-imports": noStoreUpwardImports,
    "no-ui-imports": noUiImports,
  },
});
