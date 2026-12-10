import { useGlobalSearchParams, usePathname } from "expo-router";

let currentPathname = "";
let currentId: string | undefined;

/** Imperative route lookup for actions (such as deleting a thread) without subscribing every list row to navigation. */
export function getCurrentRoute() {
  return { pathname: currentPathname, id: currentId };
}

export function CurrentRouteTracker() {
  const pathname = usePathname();
  const { id } = useGlobalSearchParams<{ id?: string }>();
  currentPathname = pathname;
  currentId = id;

  return null;
}
