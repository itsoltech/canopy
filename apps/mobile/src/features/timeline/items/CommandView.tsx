import { Text } from "react-native";
import { ItemStatus, type CommandExecution } from "@canopy/contracts";
import { commandStatus } from "@canopy/domain/items";
import { streamingText } from "@canopy/ui/streaming";
import { formatDuration } from "@canopy/domain/format";
import { previewLine } from "@canopy/domain/first-line";
import { Badge } from "../../../ui/Badge";
import { useColors, useTypography } from "../../../ui/theme";
import { CodeBlock, OutputBlock } from "../CodeBlock";
import { ItemFrame } from "../ItemFrame";
import { Aside, RowTitle } from "./parts";

/** Shell command: command line, exit code, duration; the output opens under it (web: CommandView). */
export function CommandView({
  command,
  status,
  streaming,
}: {
  command: CommandExecution;
  status: ItemStatus;
  streaming: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const preview = previewLine(command.command);
  const rowStatus = commandStatus(status, command.exitCode);
  const exitCode = rowStatus === ItemStatus.FAILED ? undefined : command.exitCode;
  const exitLabel = exitCode === undefined ? "" : `, exit code ${exitCode}`;

  return (
    <ItemFrame
      icon="command-line"
      status={rowStatus}
      label={`Command ${preview}${rowStatus === ItemStatus.FAILED ? ", Failed" : ""}${exitLabel}`}
      title={<RowTitle subject={preview} mono />}
      aside={
        <>
          {command.durationMs > 0n && <Aside>{formatDuration(command.durationMs)}</Aside>}
          {exitCode !== undefined && <Badge tone={exitCode === 0 ? "emerald" : "neutral"}>Exit {exitCode}</Badge>}
        </>
      }
    >
      <CodeBlock text={command.command} label="Command" />
      {command.cwd ? (
        <Text numberOfLines={1} style={[type.mono, { fontSize: 12, lineHeight: 20, color: c.muted }]}>
          in {command.cwd}
        </Text>
      ) : null}
      <OutputBlock
        output={streamingText(command.output, streaming)}
        blob={command.outputBlob}
        label={`Output of ${preview}`}
        empty={status === ItemStatus.IN_PROGRESS ? "Waiting for output…" : "No output."}
      />
    </ItemFrame>
  );
}
