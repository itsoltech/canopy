import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import * as Linking from "expo-linking";
import { formatRelative } from "@canopy/domain/format";
import { safeHref } from "@canopy/domain/markdown";
import type { connectors, github } from "@canopy/contracts";
import { useAppearance } from "../../state/appearance";
import { useSession } from "../../state/session";
import { useSharedQuery } from "../../state/queries";
import { Button, Notice, Sheet } from "../../ui/components";
import { ListSkeleton } from "../../ui/Skeleton";
import { styles, useColors } from "../../ui/theme";
import { useOpenSettingsSection } from "../settings/navigation";
import { MergeBlockers } from "../github/MergeBlockers";
import { GitHubMarkdown } from "../github/GitHubMarkdown";
import { PullRequestScreen } from "../github/PullRequestScreen";
import { PullRequestStatus } from "../github/PullRequestStatus";
import { accountName, type Home } from "./tracker-data";
import { Heading, IssueThreads, ReviewActions } from "./TrackerThreads";
import { checkLabel, issueStatus } from "./TrackerList";
import { DiscoveryHint } from "../explore/DiscoveryHint";

interface Detail {
  home: Home;
  close: () => void;
  back: () => void;
}

function BrowserButton({ url, githubOnly = false }: { url: string; githubOnly?: boolean }) {
  const [failed, setFailed] = useState(false);
  const c = useColors();
  const href = safeHref(url);

  if (!href || !(githubOnly ? href.startsWith("https://github.com/") : /^https?:\/\//i.test(href))) return null;

  return (
    <>
      <Button
        size="sm"
        title={githubOnly ? "Open on GitHub" : "Open in browser"}
        icon="arrow-top-right-on-square"
        onPress={() => {
          setFailed(false);
          void Linking.openURL(href).catch(() => setFailed(true));
        }}
      />
      {failed && <Notice error>Couldn’t open the link. Copy the address into your browser.</Notice>}
      {failed && (
        <Text selectable style={[styles.meta, { color: c.text }]}>
          {href}
        </Text>
      )}
    </>
  );
}

export function IssueDetail({ item, home, close, back }: Detail & { item: connectors.IssueListItem }) {
  const c = useColors();
  const openSettings = useOpenSettingsSection();

  const details = [
    issueStatus(item),
    item.assigneeLabel ? "Assigned to " + item.assigneeLabel : "Unassigned",
    item.authorLabel ? "By " + item.authorLabel : "",
    item.updatedAt ? "Updated " + formatRelative(item.updatedAt) : "",
    home.id ? home.label : "",
  ].filter(Boolean);

  return (
    <Sheet visible title={item.key} onClose={back}>
      <Text selectable style={[styles.heading, { color: c.strong }]}>
        {item.title}
      </Text>
      <Text style={[styles.meta, { color: c.muted }]}>{details.join(" · ")}</Text>
      <BrowserButton url={item.url} />
      {!!item.description.trim() && (
        <Text selectable style={[styles.body, { color: c.text }]}>
          {item.description.trim()}
        </Text>
      )}
      <IssueThreads item={item} homeId={home.id} close={close} />
      <Heading>Accounts</Heading>
      {[item.source, ...item.otherSources].map(
        (s) =>
          s && (
            <View key={s.sourceId + "\n" + s.tenantKey} style={styles.row}>
              <Text style={[styles.chrome, { flex: 1, color: c.text }]}>{accountName(s)}</Text>
              {!home.id && (
                <Button
                  size="sm"
                  title="Manage account"
                  onPress={() => {
                    close();
                    openSettings(s.kind === "native" ? "github" : "connectors");
                  }}
                />
              )}
            </View>
          ),
      )}
    </Sheet>
  );
}

function ReadOnlyPull({ id, url }: { id: string; url: string }) {
  const { client } = useSession();
  const c = useColors();

  const read = useSharedQuery(
    `GetPullRequest:${id}`,
    (signal) => client!.api.getPullRequest({ pullRequestId: id }, { signal }),
    !!client,
    60_000,
  );

  const pr = read.data;

  if (read.error)
    return (
      <>
        <Notice error>Couldn’t load the pull request. Check account access and retry.</Notice>
        <Button title="Retry" onPress={() => void read.reload().catch(() => {})} />
      </>
    );

  if (!pr) return <ListSkeleton />;

  return (
    <>
      <DiscoveryHint
        stage={3}
        text="Review the status and checks. Turn on Threads if you want to review the code in Canopy."
      />
      <Text style={[styles.heading, { color: c.strong }]}>{pr.summary?.title}</Text>
      <PullRequestStatus state={pr.summary?.state ?? ""} />
      <Text style={[styles.meta, { color: c.muted }]}>
        {[
          pr.author,
          pr.headRef + " → " + pr.baseRef,
          checkLabel(pr.summary?.checksState ?? ""),
          pr.lifecycle?.inQueue ? "In merge queue" : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      <MergeBlockers reasons={pr.lifecycle?.blockingReasons ?? []} />
      <Notice>Turn on Threads to review or change this pull request.</Notice>
      <BrowserButton url={url} githubOnly />
      {pr.checks.map((check, index) => (
        <Text key={index} style={[styles.meta, { color: c.text }]}>
          {check.name} · {checkLabel(check.state)}
        </Text>
      ))}
      {!!pr.body && <GitHubMarkdown text={pr.body} pullRequestId={id} contentId={pr.summary?.ref?.nodeId ?? ""} />}
    </>
  );
}

export function PullDetail({ item, home, close, back }: Detail & { item: github.ProjectPullRequestRow }) {
  const { client } = useSession();
  const { threadsEnabled } = useAppearance();
  const [attempt, setAttempt] = useState(0);
  const { repositoryName, number, sourceId, repositoryKey } = item;
  const homeId = home.id;

  const request = useMemo(
    () => ({
      client,
      attempt,
      input: { homeId, repositoryName, number, sourceId, repositoryKey },
    }),
    [attempt, client, homeId, repositoryName, number, sourceId, repositoryKey],
  );

  const [resolved, setResolved] = useState<{
    request: typeof request;
    destination: github.ResolveProjectPullRequestResponse["destination"];
  }>();

  const destination = resolved?.request === request ? resolved.destination : undefined;

  useEffect(() => {
    if (!request.client) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request.client.domains.github.resolveProjectPullRequest(request.input, { signal }).then(
      (result) => {
        if (!signal.aborted) setResolved({ request, destination: result.destination });
      },
      () => {
        if (!signal.aborted) setResolved({ request, destination: { case: undefined } });
      },
    );

    return () => controller.abort();
  }, [request]);
  const id = destination?.case === "pullRequestId" ? destination.value : "";

  return (
    <Sheet visible title={`${repositoryName} #${number}`} onClose={back} scroll={!id || !threadsEnabled}>
      {!destination ? (
        <ListSkeleton />
      ) : id ? (
        threadsEnabled ? (
          <PullRequestScreen
            id={id}
            embedded
            renderThreadActions={(snapshot) => (
              <>
                <DiscoveryHint
                  stage={3}
                  text="Check the results in Summary. Choose Code to review the changed files."
                />
                <ReviewActions snapshot={snapshot} row={item} close={close} />
              </>
            )}
          />
        ) : (
          <ReadOnlyPull id={id} url={item.url} />
        )
      ) : destination.case === "externalUrl" ? (
        <>
          {destination.value.startsWith("https://github.com/") && (
            <DiscoveryHint stage={3} text="Choose Open on GitHub to review changes in your browser." />
          )}
          <Heading>{item.title}</Heading>
          <PullRequestStatus state={item.state} />
          <BrowserButton url={destination.value} githubOnly />
        </>
      ) : (
        <>
          <Notice error>Couldn’t open this pull request. Check repository access and retry.</Notice>
          <Button title="Retry" onPress={() => setAttempt((n) => n + 1)} />
          <BrowserButton url={item.url} githubOnly />
        </>
      )}
    </Sheet>
  );
}
