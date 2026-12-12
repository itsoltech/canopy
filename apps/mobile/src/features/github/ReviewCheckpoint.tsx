import { useState } from "react";
import { Text, View } from "react-native";
import type { github } from "@canopy/contracts";
import {
  canMarkReviewed,
  checkpointError,
  checkpointHint,
  reviewCheckpointRequest,
  reviewStatus,
  sinceReviewFilter,
} from "@canopy/domain/github-read";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { invalidations } from "./invalidations";

export function ReviewCheckpoint({
  snapshot,
  files,
  disabled,
  filter,
  onFilter,
}: {
  snapshot: github.PullRequestSnapshot;
  files: github.PullRequestFilesPage;
  disabled: boolean;
  filter: string;
  onFilter: (filter: string) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const { client, online } = useSession();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const head = snapshot.summary?.headSha ?? "";
  const reviewed = files.reviewedSha ?? "";
  const comparing = filter === sinceReviewFilter;
  const current = head === reviewed;
  const status = reviewStatus(files.comparisonState);
  const blocked = disabled || !online || snapshot.stale || !!files.page?.stale || files.page?.headSha !== head;

  async function mark() {
    if (!client || saving || blocked || !canMarkReviewed(files, filter)) return;
    setSaving(true);
    setFailed(false);
    const request = reviewCheckpointRequest(snapshot, reviewed);

    try {
      const result = await client.api.markPullRequestReviewed(request);
      setFailed(result.reviewedSha !== head);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
      invalidations.publish(`${request.pullRequestId}:files`);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
          {comparing ? (
            !!reviewed && (
              <Text style={[type.mono, { color: c.text }]} accessibilityLabel={`${reviewed} to ${head}`}>
                {reviewed.slice(0, 7)} → {head.slice(0, 7)}
              </Text>
            )
          ) : (
            <Text style={[type.meta, { color: c.text }]}>
              {reviewed ? `Reviewed in Canopy ${reviewed.slice(0, 7)}` : reviewStatus("first")}
            </Text>
          )}
          {!!status && <Text style={[type.meta, { color: c.text }]}>{status}</Text>}
          {!comparing && !!reviewed && !current && (
            <Button size="sm" title="Compare changes" variant="text" onPress={() => onFilter(sinceReviewFilter)} />
          )}
        </View>
        {current && !comparing ? (
          <Text style={[type.meta, { color: c.muted }]}>No new changes</Text>
        ) : canMarkReviewed(files, filter) ? (
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            {!comparing && <Text style={[type.mono, { color: c.text }]}>{head.slice(0, 7)}</Text>}
            <Button
              size="sm"
              title="Mark as reviewed"
              hint={`${checkpointHint}. Current version ${head.slice(0, 7)}.`}
              busy={saving}
              disabled={blocked}
              onPress={() => void mark()}
            />
          </View>
        ) : comparing ? (
          <Button size="sm" title="Show all commits" variant="ghost" onPress={() => onFilter("")} />
        ) : null}
      </View>
      {comparing && !!files.page?.detail && !files.page.stale && <Notice>{files.page.detail}</Notice>}
      {failed && !current && <Notice error>{checkpointError}</Notice>}
    </View>
  );
}
