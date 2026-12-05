import { loadJson } from "#lib/shared/load-json.ts";
import { isJsonObject, isString } from "#lib/shared/json.ts";
import type { PageLoad } from "./$types";

export const load: PageLoad = async ({ fetch }) => {
  const [instances, models] = await Promise.all([
    loadJson(fetch, "/api/providers"),
    loadJson(fetch, "/api/models?unfiltered=1"),
  ]);

  const scope = isJsonObject(instances) ? instances["gatewayScope"] : undefined;

  return { instances, models, gatewayScope: isString(scope) ? scope : "" };
};
