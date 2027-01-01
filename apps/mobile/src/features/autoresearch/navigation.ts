import { router, useNavigation } from "expo-router";
import { useCallback } from "react";

export function useOpenRunHistory() {
  const navigation = useNavigation();

  return useCallback(() => {
    if (!navigation.isFocused()) return;

    // History, run details and clones share a route name. Return to the original
    // list (including its search and page), or replace a standalone deep link.
    const stack = navigation.getState();
    const index = stack?.index ?? 0;

    for (let i = index - 1; i >= 0; i--) {
      const previous = stack?.routes[i];

      if (previous?.name !== "autoresearch") break;
      const { params } = previous;

      if (!params || (!("run" in params) && !("create" in params))) {
        router.dismiss(index - i);

        return;
      }
    }

    router.replace("/autoresearch");
  }, [navigation]);
}
