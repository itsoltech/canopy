import { useMemo, useState } from "react";
import { View } from "react-native";
import { useSession } from "../../state/session";
import { Sheet } from "../../ui/components";
import { TrackerList } from "./TrackerList";
import { TrackerToolbar } from "./TrackerToolbar";
import { IssueDetail, PullDetail } from "./TrackerDetails";
import { listStatus, TrackerEmpty, TrackerStatus } from "./TrackerStatus";
import type { Entry, Tracker } from "./tracker-data";
import { useTracker } from "./useTracker";

interface Props {
  onClose: () => void;
}

function TrackerContent({ kind, device, onClose }: Props & { kind: Tracker; device: string }) {
  const [selected, select] = useState<Entry>();
  const [sources, setSources] = useState(false);
  const feed = useTracker(kind, device, !!selected);
  const status = useMemo(() => listStatus(feed.pages, feed.updated), [feed.pages, feed.updated]);
  const props = { status, feed, close: onClose, show: () => setSources(true) };
  const back = () => select(undefined);
  const current = selected && feed.pages.find((page) => page.home.id === selected.home.id && !page.error);

  if (selected && !current) select(undefined);

  return (
    <Sheet visible title={kind} scroll={false} onClose={onClose}>
      <View style={{ width: "100%", maxWidth: 680, flex: 1, alignSelf: "center" }}>
        <TrackerToolbar kind={kind} feed={feed} />
        <TrackerList feed={feed} kind={kind} onSelect={select} empty={<TrackerEmpty kind={kind} {...props} />} />
        <TrackerStatus {...props} visible={sources} back={() => setSources(false)} />
      </View>
      {current &&
        selected &&
        ("canonicalKey" in selected.item ? (
          <IssueDetail item={selected.item} home={selected.home} back={back} close={onClose} />
        ) : (
          <PullDetail item={selected.item} home={selected.home} back={back} close={onClose} />
        ))}
    </Sheet>
  );
}

function TrackerSheet({ kind, onClose }: Props & { kind: Tracker }) {
  const { session } = useSession();

  return session ? (
    <TrackerContent key={session.deviceId} device={session.deviceId} kind={kind} onClose={onClose} />
  ) : null;
}

export function IssuesSheet({ onClose }: Props) {
  return <TrackerSheet kind="Issues" onClose={onClose} />;
}

export function PullRequestsSheet({ onClose }: Props) {
  return <TrackerSheet kind="Pull requests" onClose={onClose} />;
}
