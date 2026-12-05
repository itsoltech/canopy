import { Code, ConnectError } from "@connectrpc/connect";
import { type MessageInitShape } from "@bufbuild/protobuf";
import { type ui } from "@canopy/contracts";

export function finishScope({
  kind,
  id,
}: {
  kind: string;
  id: string;
}): MessageInitShape<typeof ui.BotFinishScopeSchema> {
  switch (kind) {
    case "bot":
      return { target: { case: "botId", value: id } };
    case "project":
      return { target: { case: "projectId", value: id } };
    case "room":
      return { target: { case: "roomId", value: id } };
    default:
      throw new ConnectError("Unknown finish check scope.", Code.NotFound);
  }
}
