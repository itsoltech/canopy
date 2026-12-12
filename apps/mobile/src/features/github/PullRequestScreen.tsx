import { useEffect, useEffectEvent, useState } from "react";
import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import type { github } from "@canopy/contracts";
import { ConnectError } from "@connectrpc/connect";
import { useSession } from "../../state/session";
import { Button, Notice, ScreenHeader, Segmented } from "../../ui/components";
import { ScreenFrame, useContentPadding } from "../../ui/ScreenFrame";
import { ListSkeleton } from "../../ui/Skeleton";
import { toast } from "../../ui/Toast";
import { PullRequestSummary } from "./PullRequestSummary";
import { PullRequestHeader } from "./PullRequestHeader";
import { PullRequestCode } from "./PullRequestCode";
import { PullRequestTimeline } from "./PullRequestTimeline";
import { FindingTarget } from "./fixes";
import { putContext } from "./context-draft";
import { CommentComposer } from "./CommentComposer";
import { invalidations } from "./invalidations";
import { GITHUB_HOME, splitId } from "@canopy/domain/computers";
import { RepositoryAccessActions } from "./RepositoryAccessActions";
import { PrCitationTarget, prCitationSender } from "./citation-target";
import { usePullRequestRead, deniedRead, accountAccessError } from "./usePullRequestRead";
import { useWorkspace } from "../workspace/context";
import { PullRequestView, usePanelView, usePanelScroll } from "./panel-view";

export function PullRequestScreen({
  id,
  threadId,
  embedded = false,
}: {
  id: string;
  threadId?: string;
  embedded?: boolean;
}) {
  const { client, queries, online } = useSession();
  const key = `GetPullRequest:${id}`;
  const { read, denied, setDenied, accessError, setAccessError } = usePullRequestRead(id);
  const { view, tab, select: setTab } = usePanelView(id);
  const workspace = useWorkspace();
  const back = () => (embedded && workspace ? workspace.select("thread") : router.back());

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = denied ? undefined : read.data;

  async function unlink() {
    if (!client || !threadId || busy) return;
    setBusy(true);

    try {
      const current = await client.api.listThreadPullRequests({ threadId });
      await client.api.unlinkThreadPullRequest({ threadId, pullRequestId: id, expectedRevision: current.revision });
      back();
    } catch {
      setError("Could not unlink this pull request. Refresh, then retry.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    if (!client || busy) return;
    setBusy(true);
    setError("");

    try {
      queries.set(key, await client.api.refreshPullRequest({ pullRequestId: id }));
      invalidations.publish(id);
      setDenied(false);
      setAccessError("");
    } catch (cause) {
      setAccessError(accountAccessError(cause));

      if (deniedRead(ConnectError.from(cause).code)) setDenied(true);
      setError("Could not load this summary. Check account access and the connection, then retry.");
    } finally {
      setBusy(false);
    }
  }

  useMetadataRefresh(id, refresh);

  async function prepare(action: string, finding?: github.PullRequestReviewThread) {
    if (!client || !threadId || busy) return;
    setBusy(true);

    try {
      const context = await client.api.preparePullRequestContext(
        { pullRequestId: id, threadId, action, ...(finding && { findingIds: [finding.id], paths: [finding.path] }) },
        { timeoutMs: 120_000 },
      );

      putContext(threadId, context);
      back();
    } catch {
      setError("Could not prepare PR context. Check access and attachment limits, then retry.");
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <View style={{ gap: 16 }}>
      {data && (
        <PullRequestHeader
          snapshot={data}
          busy={busy || read.loading || !online}
          onrefresh={() => void refresh()}
          onunlink={threadId ? () => void unlink() : undefined}
          onmessage={toast}
          oncontext={threadId ? (action) => void prepare(action) : undefined}
        />
      )}
      <Segmented
        options={[
          { value: "summary", label: "Summary" },
          { value: "timeline", label: "Timeline" },
          { value: "code", label: "Code" },
        ]}
        value={tab}
        onChange={setTab}
      />
      <PullRequestNotices
        id={id}
        detail={data?.detail ?? ""}
        error={error}
        failed={!!read.error}
        accessError={accessError}
        busy={busy}
        onrefresh={() => void refresh()}
      />
    </View>
  );

  return (
    <PullRequestView value={view}>
      <FindingTarget
        value={{
          prepare: threadId ? (thread) => void prepare("findings", thread) : undefined,
          busy: busy || !online || !!data?.stale,
        }}
      >
        <PrCitationTarget value={prCitationSender(threadId, back)}>
          {embedded ? (
            <PullRequestContent id={id} tab={tab} data={data} header={header} failed={!!read.error} />
          ) : (
            <ScreenFrame header={<ScreenHeader title="Pull request" />}>
              <PullRequestContent id={id} tab={tab} data={data} header={header} failed={!!read.error} />
            </ScreenFrame>
          )}
        </PrCitationTarget>
      </FindingTarget>
    </PullRequestView>
  );
}

function useMetadataRefresh(id: string, refresh: () => Promise<void>) {
  const onMetadata = useEffectEvent(() => void refresh());
  useEffect(() => invalidations.subscribe(`${id}:metadata`, onMetadata), [id]);
}

function PullRequestNotices({
  id,
  detail,
  error,
  failed,
  accessError,
  busy,
  onrefresh,
}: {
  id: string;
  detail: string;
  error: string;
  failed: boolean;
  accessError: string;
  busy: boolean;
  onrefresh: () => void;
}) {
  const node = splitId(id).node;

  return (
    <>
      {!!detail && <Notice>{detail}</Notice>}
      {!!(error || failed) && (
        <Notice error>{accessError || error || "Connect to load this page. Check account access, then retry."}</Notice>
      )}
      {!!accessError && (
        <RepositoryAccessActions homeId={node ? `${GITHUB_HOME}~${node}` : ""} onconnected={onrefresh} />
      )}
      {!!(error || failed || detail) && (
        <View style={{ gap: 8 }}>
          <Button title="Retry" variant="ghost" disabled={busy} onPress={onrefresh} />
        </View>
      )}
    </>
  );
}

function PullRequestContent({
  id,
  tab,
  data,
  header,
  failed,
}: {
  id: string;
  tab: string;
  data: github.PullRequestSnapshot | undefined;
  header: React.ReactNode;
  failed: boolean;
}) {
  const [visited, setVisited] = useState(["summary"]);

  if (!visited.includes(tab)) setVisited([...visited, tab]);

  return (
    <>
      <View style={{ flex: 1, display: tab === "summary" || !data ? "flex" : "none" }}>
        <SummaryContent>
          {header}
          {data ? (
            <View style={{ gap: 20 }}>
              <PullRequestSummary key={`${data.accountId}:${data.accessRevision}:${id}`} snapshot={data} />
              <CommentComposer key={`${data.accountId}:${id}`} snapshot={data} />
            </View>
          ) : (
            !failed && <ListSkeleton rows={4} avatar inset={false} />
          )}
        </SummaryContent>
      </View>
      {data && visited.includes("timeline") && (
        <View style={{ flex: 1, display: tab === "timeline" ? "flex" : "none" }}>
          <PullRequestTimeline
            key={`${data.accountId}:${data.accessRevision}:${id}`}
            id={id}
            snapshot={data}
            header={header}
            active={tab === "timeline"}
          />
        </View>
      )}
      {data && visited.includes("code") && (
        <View style={{ flex: 1, display: tab === "code" ? "flex" : "none" }}>
          <PullRequestCode
            key={`${data.accountId}:${data.accessRevision}:${id}`}
            snapshot={data}
            header={header}
            active={tab === "code"}
          />
        </View>
      )}
    </>
  );
}

function SummaryContent({ children }: { children: React.ReactNode }) {
  const padding = useContentPadding();
  const scroll = usePanelScroll("summary");

  return (
    <ScrollView {...scroll} contentContainerStyle={{ ...padding, gap: 20 }}>
      {children}
    </ScrollView>
  );
}
