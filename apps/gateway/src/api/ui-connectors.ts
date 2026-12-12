import { create } from "@bufbuild/protobuf";
import { connectors } from "@canopy/contracts";
import { type GatewayCore } from "../core/core.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { actorUserId, deviceOf } from "./actor.ts";
import { connectorGuard } from "./ui-errors.ts";
import { OwnerIssueList, type OwnerIssueListOptions } from "../connectors/issue-list.ts";
import { issueThreadHistory } from "../connectors/issue-thread-history.ts";
import { ownerIssueScope } from "../connectors/owner-issue-sources.ts";
import { coreState } from "../core/core-context.ts";
import { moduleListAudience } from "../module-lists/audience.ts";
import type { UiHandlers } from "./ui-service.ts";
import { ConnectorTestFailure, connectorOAuthError } from "../connectors/index.ts";

/** One coordinator per gateway, so the domain service and GatewayService share cache and refreshes. */
const issueLists = new WeakMap<GatewayCore, OwnerIssueList>();

/** A separate coordinator with its own cache and timing. The handlers use the shared one below. */
export function createOwnerIssueList(core: GatewayCore, options?: OwnerIssueListOptions) {
  return new OwnerIssueList(
    {
      scope: (owner, project, source) => core[coreState].actions.run(ownerIssueScope(owner, project, source)),
      threads: (owner, project, page) =>
        core[coreState].actions.run(issueThreadHistory(owner, project, page, core.github.accounts.http.now())),
      connect: (owner, id) => core.connectors.connectReadAccount(owner, id),
      audit: async (userId, accountId, tool, outcome) => {
        await core.connectors.run((store) => store.audit({ userId, accountId }, tool, outcome));
      },
    },
    core.github.accounts,
    options,
  );
}

function ownerIssueList(core: GatewayCore) {
  const issues = issueLists.get(core) ?? createOwnerIssueList(core);

  issueLists.set(core, issues);

  return issues;
}

export function connectorsHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "listIssues"
  | "listConnectors"
  | "saveConnectorAccount"
  | "setConnectorAccess"
  | "deleteConnectorAccount"
  | "disconnectConnector"
  | "testConnector"
  | "saveConnectorOAuthApp"
  | "beginConnectorOAuth"
  | "completeConnectorOAuth"
> {
  const github = core.github.accounts;
  const issues = ownerIssueList(core);

  return {
    listIssues: (request, context) => {
      const owner = actorUserId(core, context);

      if (owner !== github.owner) throw new ConnectError("Issue list not found.", Code.NotFound);

      return issues.list(owner, () => moduleListAudience(core.computers?.store, context), request, context.signal);
    },

    listConnectors: (r) => connectorGuard(() => core.connectors.list(r)),

    saveConnectorAccount: (r) =>
      connectorGuard(async () =>
        create(connectors.ConnectorAccountResponseSchema, { account: await core.connectors.save(r) }),
      ),

    setConnectorAccess: (r) =>
      connectorGuard(async () =>
        create(connectors.ConnectorAccountResponseSchema, { account: await core.connectors.access(r) }),
      ),

    deleteConnectorAccount: (r) =>
      connectorGuard(async () => {
        await core.connectors.remove(r.accountId);

        return create(connectors.DeleteConnectorAccountResponseSchema, {});
      }),

    disconnectConnector: (r) =>
      connectorGuard(async () =>
        create(connectors.ConnectorAccountResponseSchema, { account: await core.connectors.disconnect(r.accountId) }),
      ),

    testConnector: (r) =>
      connectorGuard(async () => {
        try {
          return create(connectors.TestConnectorResponseSchema, await core.connectors.test(r.accountId));
        } catch (cause) {
          if (cause instanceof ConnectorTestFailure)
            return create(connectors.TestConnectorResponseSchema, { account: cause.account });

          throw cause;
        }
      }),

    saveConnectorOAuthApp: (r) =>
      connectorGuard(async () => {
        await core.connectors.saveApp(r);

        return create(connectors.SaveConnectorOAuthAppResponseSchema);
      }),

    beginConnectorOAuth: (r, context) =>
      connectorGuard(() => core.connectors.begin(r, deviceOf(context)?.clientKind === "mobile")),

    completeConnectorOAuth: async (r) => {
      try {
        return create(connectors.CompleteConnectorOAuthResponseSchema, await core.connectors.complete(r));
      } catch (cause) {
        const failure = connectorOAuthError(cause);

        return create(connectors.CompleteConnectorOAuthResponseSchema, {
          error: failure.message,
          failure,
        });
      }
    },
  };
}
