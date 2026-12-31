// oxlint-disable-next-line typescript/triple-slash-reference -- consumers compile this module under their own tsconfig and need the SQL module declaration.
/// <reference path="../sql-modules.d.ts" />
import agents from "./agents.sql" with { type: "text" };
import bots from "./bots.sql" with { type: "text" };
import botExecution from "./bot-execution.sql" with { type: "text" };
import computers from "./computers.sql" with { type: "text" };
import connections from "./connections.sql" with { type: "text" };
import gateway from "./gateway.sql" with { type: "text" };
import github from "./github.sql" with { type: "text" };
import memory from "./memory-and-projects.sql" with { type: "text" };
import operations from "./operations.sql" with { type: "text" };
import replication from "./replication.sql" with { type: "text" };
import schedules from "./schedules-and-usage.sql" with { type: "text" };
import resources from "./thread-resources.sql" with { type: "text" };
import threads from "./threads.sql" with { type: "text" };
import workers from "./workers.sql" with { type: "text" };
import indexes from "./indexes.sql" with { type: "text" };
import views from "./views.sql" with { type: "text" };
import usageActivityView from "./usage-activity-view.sql" with { type: "text" };
import supplemental from "./supplemental.sql" with { type: "text" };
import writeConstraints from "./behavior/write-constraints.sql" with { type: "text" };
import searchMaintenance from "./search-maintenance.sql" with { type: "text" };
import { replicationBehavior } from "./behavior/replication.ts";
import { purgeGuards } from "./behavior/purge.ts";
import projectGuards from "./behavior/project-guards.sql" with { type: "text" };
import projectCredentials from "./behavior/project-credentials.sql" with { type: "text" };
import configBehavior from "./behavior/config.sql" with { type: "text" };
import threadCreation from "./behavior/thread-creation.sql" with { type: "text" };
import threadAdmission from "./behavior/thread-admission.sql" with { type: "text" };
import threadInvariants from "./behavior/thread-invariants.sql" with { type: "text" };
import botBehavior from "./behavior/bots.sql" with { type: "text" };
import providerLimit from "./behavior/provider-limit.sql" with { type: "text" };
import memoryDrafts from "./behavior/memory-drafts.sql" with { type: "text" };
import slackBehavior from "./behavior/slack.sql" with { type: "text" };
import mobilePush from "./behavior/mobile-push.sql" with { type: "text" };

// The v1 manifest is also used to authenticate an existing database before upgrading it.
export const sqliteV1Base = [
  agents,
  bots,
  botExecution,
  computers,
  connections,
  gateway,
  github,
  memory,
  operations,
  replication,
  schedules,
  resources,
  threads,
  workers,
  indexes,
  views,
  usageActivityView,
  supplemental,
].join("\n");

export const sqliteV1Derived = [
  writeConstraints,
  searchMaintenance,
  threadInvariants,
  threadAdmission,
  threadCreation,
  configBehavior,
  memoryDrafts,
  mobilePush,
  slackBehavior,
  projectGuards,
  projectCredentials,
  replicationBehavior,
  botBehavior,
  providerLimit,
  purgeGuards,
].join("\n");

export const sqliteV1Seeds = `INSERT INTO computer_pairing_budget DEFAULT VALUES;
  INSERT INTO gateway_onboarding DEFAULT VALUES;
  INSERT INTO github_api_slots (slot) VALUES (0), (1);
  INSERT INTO provider_instances (harness, id, kind, all_workers, built_in)
    VALUES ('claude','native','native',1,1), ('codex','native','native',1,1),
           ('grok','native','native',1,1), ('antigravity','native','native',1,1);`;
