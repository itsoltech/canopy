import { ItemStatus, type AdvisorConsultation } from "@canopy/contracts";
import { advisorConsultationCopy } from "@canopy/ui/advisor";
import { Markdown } from "../../../ui/markdown";
import { advisorName, consultationKind } from "../../advisor/advisor";
import { ItemFrame } from "../ItemFrame";
import { EmptyNote, ErrorText, RowTitle, Section } from "./parts";

/**
 * A consultation of the thread's advisor (web: AdvisorConsultationView): one the main model asked for, or a review
 * the advisor ran on a ready plan or diff. Inside: what it got and its advice.
 */
export function AdvisorConsultationView({
  consultation,
  status,
}: {
  consultation: AdvisorConsultation;
  status: ItemStatus;
}) {
  const copy = advisorConsultationCopy(consultationKind(consultation.trigger));
  const running = status === ItemStatus.IN_PROGRESS;
  const name = advisorName(consultation.advisor) || "the advisor";
  const lead = running ? copy.running : copy.lead;
  const failed = status === ItemStatus.FAILED || !!consultation.error;

  return (
    <ItemFrame
      icon="chat-bubble-left-right"
      status={status}
      tone={failed ? "rose" : "neutral"}
      label={`${lead} ${name}`}
      title={<RowTitle lead={lead} subject={name} />}
    >
      {consultation.question ? (
        <Section label={copy.material}>
          <Markdown text={consultation.question} />
        </Section>
      ) : null}
      {consultation.advice ? (
        <Section label="Advice">
          <Markdown text={consultation.advice} />
        </Section>
      ) : null}
      {consultation.error ? (
        <ErrorText text={consultation.error} />
      ) : !consultation.advice && !running ? (
        <EmptyNote>No advice recorded.</EmptyNote>
      ) : null}
    </ItemFrame>
  );
}
