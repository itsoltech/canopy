import { memo, useMemo } from "react";
import { ItemStatus, type ToolCall } from "@canopy/contracts";
import { streamingText } from "@canopy/ui/streaming";
import { parseObject, type JsonObject } from "@canopy/domain/json";
import {
  describeTool,
  diffCounts,
  shellCommand,
  stripReminders,
  toolChanges,
  unwrapContent,
} from "@canopy/domain/tools";
import { Diff } from "../../../ui/Diff";
import { CodeBlock, OutputBlock } from "../CodeBlock";
import { ItemFrame } from "../ItemFrame";
import { MarkdownBody } from "./MarkdownBody";
import { Aside, DiffCounts, RawToggle, RowTitle, Section, useRoomyRows } from "./parts";
import { ImagePreview } from "../../attachments/ImagePreview";
import { useTimelineDirectory } from "../directory";
import { TextViewerButton } from "../../viewers/TextViewerButton";

/** Heavy tool output parsing runs only while the row is expanded. */
function ToolCallBody({
  call,
  status,
  streaming,
  lookBody,
  title,
  input,
  edit,
  changes,
  failed,
}: {
  call: ToolCall;
  status: ItemStatus;
  streaming: boolean;
  lookBody: ReturnType<typeof describeTool>["body"];
  title: string;
  input: JsonObject;
  edit: boolean;
  changes: ReturnType<typeof toolChanges>;
  failed: boolean;
}) {
  const directory = useTimelineDirectory();

  const result = useMemo(
    () => streamingText(stripReminders(unwrapContent(call.output), { keepLineEndings: streaming }), streaming),
    [call.output, streaming],
  );

  return (
    <>
      {edit ? (
        changes.map((change, index) => (
          <Diff key={index} diff={change.diff} label={change.movePath || change.path || "Change"} />
        ))
      ) : lookBody === "shell" ? (
        <>
          <CodeBlock text={shellCommand(input)} label="Command" />
          <OutputBlock
            output={result}
            blob={call.outputBlob}
            label="Output"
            empty={status === ItemStatus.IN_PROGRESS ? "Waiting for output…" : "No output."}
          />
        </>
      ) : lookBody === "markdown" && !failed && status !== ItemStatus.IN_PROGRESS ? (
        <MarkdownBody input={input} result={result} />
      ) : (
        <Section label="Result">
          <OutputBlock
            output={result}
            blob={call.outputBlob}
            label={`Result of ${title}`}
            empty={status === ItemStatus.IN_PROGRESS ? "Waiting for the result…" : "No result."}
          />
        </Section>
      )}
      {call.images.map((blob, index) => (
        <ImagePreview
          key={blob.sha256}
          source={{ kind: "thread", threadId: directory.sourceId || directory.currentId, ...blob }}
          name={`Tool image ${index + 1}.png`}
        />
      ))}
      {lookBody === "markdown" && call.outputBlob ? (
        <TextViewerButton blob={call.outputBlob} label={`Result of ${title}`} />
      ) : null}
      <RawToggle
        parts={[
          { label: "Input", text: call.inputJson === "{}" || call.inputJson === "null" ? "" : call.inputJson },
          { label: "Result", text: call.output },
        ]}
      />
    </>
  );
}

/**
 * Built-in, MCP or dynamic tool as the shared registry describes it (web: ToolCallView): a title in words with its
 * subject; inside, an edit's diff, a shell call's command or the result, and the raw input and result behind
 * "Show raw".
 */
export const ToolCallView = memo(function ToolCallView({
  call,
  status,
  streaming,
}: {
  call: ToolCall;
  status: ItemStatus;
  streaming: boolean;
}) {
  const roomy = useRoomyRows();
  const running = status === ItemStatus.IN_PROGRESS;
  const look = useMemo(() => describeTool({ ...call, running }), [call, running]);
  const input = useMemo(() => parseObject(call.inputJson), [call.inputJson]);
  const failed = call.isError || status === ItemStatus.FAILED;
  const edit = look.body === "edit" || look.body === "patch";
  const changes = useMemo(() => (edit ? toolChanges(call.name, input) : []), [edit, call.name, input]);
  const counts = useMemo(() => (edit ? diffCounts(changes) : undefined), [edit, changes]);

  const title = call.connectorAccountId
    ? `${call.server} · ${call.connectorAccountName} · ${call.name.split("__").at(-1)?.replaceAll("_", " ") ?? ""}`
    : look.title;

  return (
    <ItemFrame
      icon={look.icon}
      status={status}
      tone={failed ? "rose" : "neutral"}
      label={[title, look.subject].filter(Boolean).join(" ")}
      title={<RowTitle lead={title} subject={look.subject} mono={look.mono} />}
      aside={
        <>
          {counts && <DiffCounts {...counts} />}
          {look.detail && roomy ? <Aside>{look.detail}</Aside> : null}
          {call.isError && status !== ItemStatus.FAILED && <Aside tone="rose">Error</Aside>}
        </>
      }
      renderBody={() => (
        <ToolCallBody
          call={call}
          status={status}
          streaming={streaming}
          lookBody={look.body}
          title={title}
          input={input}
          edit={edit}
          changes={changes}
          failed={failed}
        />
      )}
    />
  );
});
