import { View } from "react-native";
import { Icon } from "../../ui/Icon";
import { useColors } from "../../ui/theme";
import { ComposerPill } from "../threads/ComposerBox";
import { roleName, slugName } from "./roles";
import type { NewThreadRole } from "./useNewThreadRole";

/** The new thread's role, before its model. Hidden while the checkout has no thread roles and none is chosen. */
export function AgentRolePill({ role, onPress }: { role: NewThreadRole; onPress: () => void }) {
  const c = useColors();

  if (!role.roles.length && !role.value) return null;
  const label = role.role ? roleName(role.role) : role.value ? slugName(role.value) : "No role";

  return (
    <ComposerPill
      icon="user"
      leading={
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
      }
      title={label}
      warning={Boolean(role.problem)}
      accessibilityLabel={`Agent role: ${label}${role.overridden ? ", model changed for this thread" : ""}`}
      onPress={onPress}
    />
  );
}
