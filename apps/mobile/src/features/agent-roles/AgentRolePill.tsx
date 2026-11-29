import { View } from "react-native";
import { Icon } from "../../ui/Icon";
import { useColors } from "../../ui/theme";
import type { RolePill } from "../threads/ComposerModelBar";
import { roleName, slugName } from "./roles";
import type { NewThreadRole } from "./useNewThreadRole";

/**
 * The new thread's role pill, before its model in the composer's model bar. None while the checkout has no thread
 * roles and none is chosen.
 */
export function useAgentRolePill(role: NewThreadRole, onPress: () => void): RolePill | undefined {
  const c = useColors();

  if (!role.roles.length && !role.value) return undefined;
  const label = role.role ? roleName(role.role) : role.value ? slugName(role.value) : "No role";

  return {
    leading: (
      <View>
        <Icon name="user" size={14} color={role.problem ? c.warning : c.muted} />
        {role.overridden ? (
          <View
            style={{
              position: "absolute",
              top: -1,
              right: -2,
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: c.accent,
            }}
          />
        ) : null}
      </View>
    ),
    title: label,
    warning: Boolean(role.problem),
    accessibilityLabel: `Agent role: ${label}${role.overridden ? ", model changed for this thread" : ""}`,
    onPress,
  };
}
