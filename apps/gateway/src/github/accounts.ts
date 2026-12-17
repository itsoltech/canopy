import { runDatabase } from "../database-runner.ts";
import { agentBinding } from "./agent-access.ts";
import { ownerModuleEnabled } from "../store/module-access.ts";
import { create } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { Cause, Effect, Exit, Schema } from "effect";
import type { GitHubRuntime } from "./ports.ts";
import { GitHubStore } from "./store.ts";
import { GitHubHttp, type GitHubOptions } from "./http.ts";
import { GitHubAccess, type RunGitHub } from "./access.ts";
import { GitHubDeviceFlow } from "./device.ts";
import { GitHubCatalogue } from "./catalogue.ts";
import { accountView, reconnect } from "./records.ts";
import { User } from "./schemas.ts";
import { GitHubPat } from "./pat.ts";
import { stopProjectPrList } from "./project-pr-list.ts";
import { GitHubPullRequests } from "./pull-requests.ts";
import { GitHubBackground } from "./background.ts";
import { GitHubMutations } from "./mutations.ts";
import { queryRpc } from "../diagnostics/query-context.ts";

/** GitHub access and credentials stay at the owner’s home gateway. */
export class GitHubAccounts {
  readonly run: RunGitHub;
  readonly http: GitHubHttp;
  readonly access: GitHubAccess;
  readonly device: GitHubDeviceFlow;
  readonly catalogue: GitHubCatalogue;
  readonly pat: GitHubPat;
  readonly prs: GitHubPullRequests;
  readonly background: GitHubBackground;
  readonly mutations: GitHubMutations;
  constructor(
    readonly runtime: GitHubRuntime,
    readonly owner: string,
    options: GitHubOptions = {},
    publish: (ids: readonly string[]) => Promise<void> = async () => {},
    archive: (threadId: string) => Promise<void> = async () => {},
    settleCheckNotes?: () => Promise<void>,
  ) {
    this.run = async (use) => {
      const result = await runDatabase(runtime, Effect.exit(GitHubStore.use(use).pipe(queryRpc)));

      if (Exit.isFailure(result)) throw Cause.squash(result.cause);

      return result.value;
    };

    this.http = new GitHubHttp(options);
    this.pat = new GitHubPat(runtime, owner, (account) => this.prs.changed({ account }));
    this.access = new GitHubAccess(
      this.run,
      this.http,
      owner,
      async (row) => {
        try {
          // SAFETY: the database requires a connector reference for every PAT account reaching this callback.
          const value = await this.pat.read(row.connector_account_id!);

          if (value.revision !== row.connector_revision) throw reconnect();

          return value.token;
        } catch {
          await this.access.revoke(row);
          throw reconnect();
        }
      },
      (account) => this.prs.changed({ account, revisionChanged: true }),
    );
    this.prs = new GitHubPullRequests(this, publish);
    this.mutations = new GitHubMutations(this.prs);
    this.background = new GitHubBackground(this.prs, archive, settleCheckNotes);
    this.catalogue = new GitHubCatalogue(this.access, this.prs.client, (account) => this.prs.changed({ account }));
    this.device = new GitHubDeviceFlow(this.run, this.http, owner, (id) => this.catalogue.refresh(id));
  }
  agentBinding(connectorId: string, expectedRevision: bigint) {
    return agentBinding(this, connectorId, expectedRevision);
  }
  threadsEnabled() {
    return runDatabase(this.runtime, ownerModuleEnabled(this.owner, "threads"));
  }
  async list() {
    await this.pat.invalidate();
    const [rows, pats] = await Promise.all([this.run((s) => s.list(this.owner)), this.pat.candidates()]);

    return create(github.GitHubAccountsResponseSchema, {
      configured: this.http.config.configured,
      installUrl: this.http.config.configured
        ? `https://github.com/apps/${this.http.config.slug}/installations/new`
        : "",
      accounts: rows.map(accountView),
      patCandidates: pats.map((p) => ({ connectorAccountId: p.id, name: p.name })),
    });
  }
  async stop() {
    await this.background.stop();
    await Promise.all([stopProjectPrList(this.prs), this.prs.client.stop()]);
    await this.device.stop();
    await this.catalogue.stop();
  }
  async disconnect(id: string) {
    this.prs.client.abort(id);
    const account = await this.run((s) => s.clear(this.owner, id, "disconnected"));
    this.catalogue.abort(id);
    await this.prs.changed({ account: id, revisionChanged: true });

    return create(github.GitHubAccountResponseSchema, { account });
  }
  async usePat(id: string) {
    const value = await this.pat.read(id);
    const user = Schema.decodeUnknownSync(User)(await this.http.get("/user", value.token));
    const row = await this.pat.save(id, value.revision, String(user.id), user.login, user.type ?? "User");

    return create(github.GitHubAccountResponseSchema, { account: accountView(row) });
  }
}
