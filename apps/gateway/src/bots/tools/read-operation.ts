import { isUuid } from "../../store/uuid.ts";
import { Invalid } from "../../store/errors.ts";
import { readBotOperations } from "../store-operations.ts";
import { define, object, str } from "./shared.ts";

export const readBotOperationTool = define(
  "read_bot_operation",
  "Read a saved operation by operation_id or list receipts for one turn_id. Use page.next_before with the same turn_id to continue. An accepted request can still be in progress. For an unknown outcome, check the destination before repeating a write.",
  object({
    operation_id: str,
    turn_id: str,
    before: str,
    limit: { type: "integer", minimum: 1, description: "Page size, up to 20." },
  }),
  "Checking operation receipts",
  (c) => {
    const operationId = c.optional("operation_id");
    const turnId = c.optional("turn_id");
    const before = c.optional("before");
    const limit = c.integer("limit") ?? 10;

    if (limit > 20) throw new Invalid("Use a page size between 1 and 20.");

    if (
      operationId
        ? !isUuid(operationId) || Object.keys(c.args).length !== 1
        : !isUuid(turnId) || c.args["operation_id"] !== undefined || (c.args["before"] !== undefined && !isUuid(before))
    )
      throw new Invalid("Use one operation_id, or a turn_id with its optional page size and cursor.");

    return c.host.actions.run(
      readBotOperations(c.host.userId, c.turn, {
        operationId,
        turnId,
        before,
        limit,
      }),
    );
  },
  "read",
);
