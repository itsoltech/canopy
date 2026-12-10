import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema, RunBotTurnSchema } from "@canopy/contracts";

export interface StoredCommand {
  payload: Uint8Array;
  tool_payload: Uint8Array | null;
}

// Each definition encodes a RunBotTurn containing exactly one repeated tool field.
// Concatenating the fields reconstructs the list, including duplicate entries and unknown fields.
export const packedBotTools = (id: "c.id" | "s.id") =>
  `(SELECT CAST(group_concat(d.payload,x'' ORDER BY r.ordinal) AS BLOB)
    FROM bot_command_tools r JOIN bot_tool_definitions d ON d.id=r.definition_id WHERE r.command_id=${id})`;

export function readCommand({ payload, tool_payload }: StoredCommand) {
  const command = fromBinary(CommandSchema, payload);

  if (tool_payload) {
    if (command.kind.case !== "runBotTurn") throw new Error("Stored tool definitions require a bot command");
    command.kind.value.tools = fromBinary(RunBotTurnSchema, tool_payload).tools;
  }

  return command;
}
