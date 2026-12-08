export type ModuleId = "threads" | "bots";

export function validModuleOrder(order: readonly string[]): order is readonly [ModuleId, ...ModuleId[]] {
  const [first, second] = order;

  return (
    (first === "threads" || first === "bots") &&
    (order.length === 1 || (order.length === 2 && (second === "threads" || second === "bots") && first !== second))
  );
}

/** The enabled modules, always Threads before Bots: a saved order no longer applies. Existing accounts have both. */
export function enabledModules(settings?: { enabled: readonly string[] }): [ModuleId, ...ModuleId[]] {
  const enabled = settings?.enabled ?? [];

  return validModuleOrder(enabled) && enabled.length === 1 ? [enabled[0]] : ["threads", "bots"];
}
