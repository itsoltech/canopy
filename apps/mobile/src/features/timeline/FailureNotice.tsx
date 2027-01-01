import { useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { plural } from "@canopy/domain/humanize";
import { safeFailureDetail } from "@canopy/domain/failures";
import { failurePresentation, policyPauseExplanation } from "@canopy/client-state/failure-presentation";
import { usageFailureHeading } from "@canopy/domain/provider-usage";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { Chevron } from "../../ui/MotionViews";
import type { useThreadHistoryPage } from "../../state/thread-history";
import { HistoryFooter } from "../../ui/HistoryFooter";
import { CopyAction } from "../viewers/copy-action";
import { useTimelineThread } from "./directory";
import { TimelineDisclosure } from "./TimelineDisclosure";

export interface PolicyReview {
  readonly text: string;
  readonly reports: readonly ui.Turn[];
  readonly earlier: ReturnType<typeof useThreadHistoryPage> | undefined;
}

const noticeStyles = StyleSheet.create({
  notice: { gap: 8 },
  pause: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 4 },
  actions: { flexWrap: "wrap", columnGap: 12, rowGap: 0 },
  reports: { gap: 12 },
  report: { gap: 4 },
});

function DisclosureButton({ label, open, onPress }: { label: string; open: boolean; onPress: () => void }) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { gap: 6, minHeight: 48, maxWidth: "100%", opacity: pressed ? 0.6 : 1 }]}
    >
      <Chevron open={open} size={14} color={c.faint} />
      <Text style={[styles.meta, { color: c.soft, flexShrink: 1 }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * A failed turn or bot reply (web: FailureNotice): a heading, what it means in words, a hint for a login and the
 * technical details behind "Show details".
 */
export function FailureNotice({
  message,
  code = "",
  source = "",
  classification = "",
  authHint = "",
  heading = "Could not finish this turn",
  historical = false,
  policyReview,
  usageAction,
  proxy = false,
}: {
  message: string;
  code?: string;
  source?: string;
  classification?: string;
  authHint?: string;
  heading?: string;
  historical?: boolean;
  policyReview?: PolicyReview | undefined;
  usageAction?: ReactNode;
  /** Through a proxy, a limit belongs to an upstream account, not the user's plan. */
  proxy?: boolean;
}) {
  const c = useColors();
  const paused = policyReview !== undefined;
  const failure = failurePresentation(message, code, proxy, paused ? "policy_rejection" : classification);
  const tone = useTone(paused ? "amber" : "rose");

  const title =
    failure.kind === "usage_limit" ? (!proxy && usageFailureHeading(code)) || "Usage limit reached" : heading;

  const details = safeFailureDetail(
    [source && `Source: ${source}`, code && `Code: ${code}`, message].filter(Boolean).join("\n"),
  );

  return (
    <View
      accessibilityRole="alert"
      style={
        paused
          ? [noticeStyles.pause, { backgroundColor: tone.panel.background, borderColor: tone.panel.ring }]
          : noticeStyles.notice
      }
    >
      <Text style={[styles.body, { fontFamily: font.medium, color: tone.text }]}>{paused ? "Work paused" : title}</Text>
      {(!historical || failure.kind === "policy_rejection") && (
        <Text style={[styles.body, { color: paused ? tone.panel.text : c.muted }]}>
          {paused ? policyPauseExplanation : failure.explanation}
        </Text>
      )}
      {!historical && failure.kind === "auth_required" && authHint ? (
        <Text style={[styles.body, { color: c.muted }]}>{authHint}</Text>
      ) : null}
      {failure.kind === "usage_limit" && usageAction}
      <FailureActions details={details} policyReview={policyReview} />
    </View>
  );
}

function FailureActions({ details, policyReview }: { details: string; policyReview: PolicyReview | undefined }) {
  const c = useColors();
  const type = useTypography();
  const [open, setOpen] = useState<"request" | "details" | "reports">();
  const reports = policyReview?.reports;
  const earlier = open === "request" ? policyReview?.earlier : undefined;

  useEffect(() => {
    if (earlier && !earlier.loading && !earlier.error) void earlier.load();
  }, [earlier]);

  return (
    <View>
      <View style={[styles.row, noticeStyles.actions]}>
        {policyReview && (policyReview.text || policyReview.earlier || open === "request") && (
          <DisclosureButton
            label="Review request"
            open={open === "request"}
            onPress={() => setOpen(open === "request" ? undefined : "request")}
          />
        )}
        {reports && reports.length > 0 && (
          <DisclosureButton
            label={`View ${plural(reports.length, "report")}`}
            open={open === "reports"}
            onPress={() => setOpen(open === "reports" ? undefined : "reports")}
          />
        )}
        <DisclosureButton
          label={open === "details" ? "Hide details" : "Show details"}
          open={open === "details"}
          onPress={() => setOpen(open === "details" ? undefined : "details")}
        />
      </View>
      {policyReview && (
        <TimelineDisclosure open={open === "request"}>
          {policyReview.earlier ? (
            <HistoryFooter history={policyReview.earlier} hasMore />
          ) : (
            <Text selectable style={[styles.body, { color: c.text }]}>
              {policyReview.text || "No earlier message from you in this thread."}
            </Text>
          )}
        </TimelineDisclosure>
      )}
      <TimelineDisclosure open={open === "details"}>
        <View style={{ gap: 4 }}>
          <Text selectable style={[type.mono, { color: c.muted }]}>
            {details}
          </Text>
          <View style={{ alignItems: "flex-start" }}>
            <CopyAction text={details} label="Copy error details" />
          </View>
        </View>
      </TimelineDisclosure>
      {reports && reports.length > 0 && (
        <TimelineDisclosure open={open === "reports"}>
          <WaitingReports reports={reports} />
        </TimelineDisclosure>
      )}
    </View>
  );
}

function WaitingReports({ reports }: { reports: readonly ui.Turn[] }) {
  return (
    <View style={noticeStyles.reports}>
      {reports.map((turn) => (
        <WaitingReport key={turn.id} turn={turn} />
      ))}
    </View>
  );
}

function WaitingReport({ turn }: { turn: ui.Turn }) {
  const c = useColors();
  const sender = useTimelineThread(turn.sourceThreadId);

  return (
    <View style={noticeStyles.report}>
      <Text selectable style={[styles.label, { color: c.strong }]}>
        {sender?.title || turn.sender?.title || "Another thread"}
      </Text>
      <Text selectable style={[styles.body, { color: c.text }]}>
        {turn.messageText || "No message."}
      </Text>
    </View>
  );
}
