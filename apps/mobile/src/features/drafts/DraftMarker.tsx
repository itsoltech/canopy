import { useCallback, useMemo, useSyncExternalStore, useEffect, useState } from "react";
import { Text } from "react-native";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useVisibility } from "../../ui/viewport";
import { styles, useColors } from "../../ui/theme";
import { Icon } from "../../ui/Icon";

export function DraftMarker({ threadId, compact = false }: { threadId: string; compact?: boolean }) {
  const c = useColors();
  const { drafts, client, online } = useSession();
  const visible = useVisibility();
  const [remote, setRemote] = useState(() => Boolean(drafts?.remote.peek()?.threadIds.includes(threadId)));
  useEffect(() => {
    if (!visible || !client || !drafts) return;

    const update = () => {
      const cached = drafts.remote.peek();

      if (cached) {
        setRemote(cached.threadIds.includes(threadId));

        return;
      }

      if (!online) return;
      void drafts.remote
        .load(client.api, drafts.deviceId)
        .then((page) => setRemote(page.threadIds.includes(threadId)))
        .catch(() => {});
    };

    update();

    return drafts.subscribeRemote(update);
  }, [drafts, client, online, threadId, visible]);
  const target = useMemo(() => create(ui.ComposerDraftTargetSchema, { threadId }), [threadId]);

  const subscribe = useCallback(
    (notify: () => void) => drafts?.local.subscribeKey(target, notify) ?? (() => {}),
    [drafts, target],
  );

  const local = useSyncExternalStore(subscribe, () => Boolean(drafts?.local.get(target)));
  const present = local || remote;

  if (compact) return present ? <Icon name="pencil-square" size={16} color={c.muted} label="Draft" /> : null;

  return (
    <Text
      accessibilityLabel={present ? "Draft" : undefined}
      accessibilityElementsHidden={!present}
      importantForAccessibility={present ? "auto" : "no-hide-descendants"}
      style={[styles.meta, { width: 36, color: c.muted, opacity: present ? 1 : 0 }]}
    >
      Draft
    </Text>
  );
}
