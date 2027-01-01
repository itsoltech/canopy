import { create } from "@bufbuild/protobuf";
import { ConnectorToolSchema } from "@canopy/contracts";
import type { ToolSpec } from "../bots/types.ts";
import { redactConnector } from "./oauth.ts";
import type { AccountRow, Credentials } from "./records.ts";
import { slackWrite, slackPostName, slackEditName } from "./slack-post-action.ts";

/** Bind a discovery result to the saved account, including when discovery preceded its creation. */
export function testedConnectorTools(
  row: Pick<AccountRow, "id" | "name" | "connector_type" | "namespace">,
  value: Credentials,
  catalog: readonly ToolSpec[],
) {
  return catalog.flatMap((tool) => {
    const remote = tool.remoteName ?? tool.name;

    if (
      slackWrite(remote) ||
      (row.connector_type === "slack" && [slackPostName(row), slackEditName(row)].includes(tool.name)) ||
      redactConnector(remote, value) !== remote ||
      redactConnector(tool.name, value) !== tool.name
    )
      return [];

    return create(ConnectorToolSchema, {
      accountId: row.id,
      connectorType: row.connector_type,
      accountName: row.name,
      name: tool.name,
      remoteName: remote,
      description: redactConnector(tool.description, value),
      inputSchemaJson: redactConnector(JSON.stringify(tool.parameters), value),
      readOnly: tool.readOnly === true,
    });
  });
}
