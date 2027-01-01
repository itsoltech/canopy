import { useMemo, useState } from "react";
import { View } from "react-native";
import { useSession } from "../../state/session";
import { useAppearance } from "../../state/appearance";
import { Sheet } from "../../ui/components";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { useDiscoveryInput } from "../explore/actions";
import { TrackerList } from "./TrackerList";
import { TrackerToolbar } from "./TrackerToolbar";
import { IssueDetail, PullDetail } from "./TrackerDetails";
import { hasFilters, listStatus, TrackerEmpty, TrackerStatus, type Status } from "./TrackerStatus";
import type { Entry, Tracker } from "./tracker-data";
import { useTracker, type Feed } from "./useTracker";

interface Props {
  onClose: () => void;
}

function ReviewHint({ feed, status }: { feed: Feed; status: Status }) {
  const { threadsEnabled } = useAppearance();

  if (feed.problem || (feed.loading && !feed.pages.length)) return null;
  const requested = feed.filters?.involvement === "review_requested";
  const empty = !feed.pages.some((page) => page.items.length);

  if (status.count)
    return <DiscoveryHint stage={2} text="Choose Check status to see which repositories need attention." />;

  if (status.syncing && empty) return null;

  if (empty && (feed.query || hasFilters(feed)))
    return (
      <DiscoveryHint
        stage={3}
        text={
          feed.query
            ? "Clear the search to check other pull requests."
            : "Choose Clear filters to check other pull requests."
        }
      />
    );

  if (empty && !feed.pages.some((page) => page.sources.length))
    return (
      <DiscoveryHint
        stage={2}
        text={
          threadsEnabled
            ? "Choose Open Projects to select the directory for your GitHub repository."
            : "Choose Open General to review the Threads module."
        }
      />
    );

  if (empty)
    return <DiscoveryHint stage={3} text="Open Filters and choose All under State to review earlier changes." />;

  if (feed.version >= 2 && !requested)
    return <DiscoveryHint stage={2} text="Choose To review to see pull requests waiting for you." />;

  return <DiscoveryHint stage={requested ? 3 : 2} text="Open a pull request to review the changes and checks." />;
}

function TrackerContent({ kind, device, onClose }: Props & { kind: Tracker; device: string }) {
  const [selected, select] = useState<Entry>();
  const [sources, setSources] = useState(false);
  const feed = useTracker(kind, device, !!selected);
  const status = useMemo(() => listStatus(feed.pages, feed.updated), [feed.pages, feed.updated]);
  const source = useDiscoveryInput("library");
  const review = kind === "Pull requests" && source?.task === "review-pr";
  const props = { status, feed, close: onClose, show: () => setSources(true), review };
  const back = () => select(undefined);
  const current = selected && feed.pages.find((page) => page.home.id === selected.home.id && !page.error);

  if (selected && !current) select(undefined);

  return (
    <Sheet visible title={kind} scroll={false} onClose={onClose}>
      <View style={{ width: "100%", maxWidth: 680, flex: 1, alignSelf: "center" }}>
        <TrackerToolbar kind={kind} feed={feed} />
        <TrackerList
          feed={feed}
          kind={kind}
          onSelect={select}
          guide={review && !selected && !sources ? <ReviewHint feed={feed} status={status} /> : undefined}
          empty={<TrackerEmpty kind={kind} {...props} />}
        />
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
