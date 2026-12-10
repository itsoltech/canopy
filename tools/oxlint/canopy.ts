import { definePlugin } from "@oxlint/plugins";
import { noCrossAppImports } from "./app-boundaries.ts";
import { noCoreImports, noGatewayDirCycles, noRawRuntime, noSqlInCoreApi, noStoreUpwardImports } from "./gateway.ts";
import { noFocusedBunTests } from "./no-focused-bun-tests.ts";
import { noClientStateImports, noUiImports } from "./ui-boundaries.ts";

export default definePlugin({
  meta: { name: "canopy" },
  rules: {
    "no-client-state-imports": noClientStateImports,
    "no-core-imports": noCoreImports,
    "no-cross-app-imports": noCrossAppImports,
    "no-focused-bun-tests": noFocusedBunTests,
    "no-gateway-dir-cycles": noGatewayDirCycles,
    "no-raw-runtime": noRawRuntime,
    "no-sql-in-core-api": noSqlInCoreApi,
    "no-store-upward-imports": noStoreUpwardImports,
    "no-ui-imports": noUiImports,
  },
});
