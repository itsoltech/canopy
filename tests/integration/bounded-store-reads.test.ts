import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { authorizeBusCall } from "@canopy/domain";
import { AgentBusStore, GatewayStore, InstanceStore, truncate } from "@canopy/gateway/store";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { watchTexts } from "../../apps/gateway/src/bots/store-wakeups.ts";
import { startTestGateway, type TestGateway } from "./support/gateway.ts";

describe("bounded history and notification reads", () => {
  let gateway: TestGateway;
  let thread: string;
  const query = (sql: string, args: unknown[] = []) => gateway.core.linkedAgents.query(sql, args);
  beforeAll(async () => {
    gateway = await startTestGateway();
    const project = (await gateway.api.createProject({ name: "Bounded reads" })).project!.id;

    const workspace = (
      await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/bounded" })
    ).workspace!.id;

    thread = (
      await gateway.api.createThread({
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!.id;
  }, 60_000);
  afterAll(async () => {
    await gateway?.close();
  });

  test("batched UUID aliases preserve owned targets without authorizing another owner's thread", async () => {
    const own = crypto.randomUUID();
    const foreign = crypto.randomUUID();
    const other = crypto.randomUUID();
    await query("INSERT INTO users(id,email,display_name,role) VALUES($1,$2,'Other','user')", [
      other,
      `${other}@example.test`,
    ]);
    await query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$1,'Other','other')", [other]);
    await query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
      SELECT $1,$1,project_id,owner_user_id,'main','gateway','anthropic','idle' FROM threads WHERE id=$2
      UNION ALL SELECT $3,$3,$4,$4,'main','gateway','anthropic','idle'`,
      [own, thread, foreign, other],
    );
    const ids = [own, own.toUpperCase(), foreign.toUpperCase()];

    const { facts } = await gateway.runtime.runPromise(
      AgentBusStore.use((s) =>
        s.facts({
          source: { callId: crypto.randomUUID(), threadId: thread, turnId: "", itemId: "" },
          targetIds: [...ids, "invalid"],
        }),
      ),
    );

    for (const id of ids.slice(0, 2)) {
      expect(facts.targets.get(id)?.id).toBe(own);
      expect(authorizeBusCall({ tool: "get_thread", args: { thread_id: id } }, facts).allowed).toBe(true);
    }

    expect(facts.targets.has(foreign.toUpperCase())).toBe(false);
    expect(authorizeBusCall({ tool: "get_thread", args: { thread_id: foreign.toUpperCase() } }, facts).allowed).toBe(
      false,
    );
    expect(facts.targets.has("invalid")).toBe(false);
  });

  const turn = async (ordinal: number) => {
    const id = crypto.randomUUID();
    await query(
      "INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,status,first_seq,last_seq,completed_at) VALUES($1,$2,$3,'user',$4,'{}','completed',$3,$3,strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))",
      [id, thread, ordinal, gateway.userId],
    );

    return id;
  };

  test("branch context preserves the first and latest three nonempty requests, without duplicates", async () => {
    expect((await gateway.runtime.runPromise(GatewayStore.use((s) => s.branchContext(thread)))).requests).toEqual([]);
    const all: string[] = [];

    for (let ordinal = 1; ordinal <= 7; ordinal++) {
      const id = await turn(ordinal);
      const text = `request-${ordinal}`;
      await query("UPDATE turns SET input=json_object('text',$2) WHERE id=$1", [id, text]);
      all.push(text);
      const result = await gateway.runtime.runPromise(GatewayStore.use((s) => s.branchContext(thread)));
      expect(result.requests).toEqual([...all.slice(0, 1), ...all.slice(1).slice(-3)]);
    }

    const empty = await turn(8);
    await query("UPDATE turns SET input='{}' WHERE id=$1", [empty]);
    expect((await gateway.runtime.runPromise(GatewayStore.use((s) => s.branchContext(thread)))).requests).toEqual([
      "request-1",
      "request-5",
      "request-6",
      "request-7",
    ]);
  });

  test("watch result excludes tool blobs and preserves newlines and UTF-16 prefix semantics", async () => {
    const id = await turn(9);
    await query(
      `INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES($1,'large-tool',$2,'tool_call','completed',json_object('toolCall',json_object('output',$3)),100,100),
      ($1,'first-answer',$2,'agent_message','completed',json_object('agentMessage',json_object('text',$4)),101,101),
      ($1,'next-answer',$2,'agent_message','completed','{"agentMessage":{"text":"next"}}',102,102)`,
      [thread, id, "x".repeat(1000000), "a".repeat(79999)],
    );

    const read = () =>
      gateway.runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          return (yield* watchTexts(sql, [{ thread, turn: id }])).get(id);
        }),
      );

    expect(await read()).toBe("a".repeat(79999) + "\n");
    const unicode = "😀".repeat(39999) + "a";
    await query(
      "UPDATE thread_items SET content=json_object('agentMessage',json_object('text',$3)) WHERE thread_id=$1 AND item_id=$2",
      [thread, "first-answer", unicode],
    );
    expect(await read()).toBe((unicode + "\nnext").slice(0, 80000));
  });

  test("notification keysets cover every row after terminal cursor changes with bounded text and projection", async () => {
    const id = await turn(10);
    await query(
      `INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
      VALUES($1,'notification-answer',$2,'agent_message','completed',json_object('agentMessage',json_object('text',$3)),103,103)`,
      [thread, id, "a".repeat(30000)],
    );
    const largeArguments = JSON.stringify({ large: "x".repeat(10000) });
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= 150; n++) {
              yield* sql`INSERT INTO agent_bus_calls(id,source_thread_id,tool,arguments,status,target_thread_id,target_turn_id,hops,notify,notify_status,completed_at)
                VALUES(${crypto.randomUUID()},${thread},'send_message',${largeArguments},'completed',${thread},${id},1,1,'pending',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))`;
            }
          }),
        ),
      ),
    );

    const page = (after?: string) =>
      gateway.runtime.runPromise(AgentBusStore.use((s) => s.dueNotifications(gateway.userId, id, after)));

    const first = await page();
    expect(first).toHaveLength(50);
    expect(first[0]?.lastMessage).toHaveLength(20001);
    expect(first[0]?.lastMessageLength).toBe(30000);
    expect(first[0]?.call).not.toHaveProperty("arguments");
    await query("UPDATE agent_bus_calls SET notify_status='superseded' WHERE id=$1", [first.at(-1)!.call.id]);
    const second = await page(first.at(-1)!.call.id);
    const third = await page(second.at(-1)!.call.id);
    expect(new Set([...first, ...second, ...third].map((n) => n.call.id)).size).toBe(150);
    expect(await page(third.at(-1)!.call.id)).toEqual([]);
    await query(
      "UPDATE thread_items SET content=json_object('agentMessage',json_object('text',$2)) WHERE thread_id=$1 AND item_id='notification-answer'",
      [thread, "😀".repeat(30000)],
    );
    const unicode = (await page())[0]!;
    expect(unicode.lastMessageLength).toBe(60000);
    expect(truncate(unicode.lastMessage, 20000, unicode.lastMessageLength)).toBe(
      "😀".repeat(10000) + "… [40000 more characters]",
    );
  });

  test("batched secret references keep values encrypted at rest and resolve duplicate references", async () => {
    const secret = await gateway.runtime.runPromise(
      GatewayStore.use((s) =>
        s.putSecret({
          ownerUserId: gateway.userId,
          name: "synthetic-batch-secret",
          plaintext: "synthetic-value",
          createdBy: gateway.userId,
        }),
      ),
    );

    await gateway.runtime.runPromise(
      GatewayStore.use((s) =>
        s.setWorkerConfig(
          gateway.workerId,
          {
            profiles: [{ id: "batch-a" }, { id: "batch-b" }],
          },
          gateway.userId,
          { "batch-a": secret, "batch-b": secret },
        ),
      ),
    );
    const config = await gateway.runtime.runPromise(GatewayStore.use((s) => s.workerConfig(gateway.workerId)));
    expect(config?.profiles.map((p) => p.apiKey)).toEqual(["synthetic-value", "synthetic-value"]);
    const stored = await query("SELECT config FROM worker_configs WHERE worker_id=$1", [gateway.workerId]);
    expect(JSON.stringify(stored)).not.toContain("synthetic-value");
    expect(
      (await query("SELECT secret_id FROM worker_config_secrets WHERE worker_id=$1", [gateway.workerId])).length,
    ).toBe(1);
  });

  test("provider settings omit another owner's instances and worker assignments", async () => {
    const other = crypto.randomUUID();
    const worker = crypto.randomUUID();
    await query(
      "INSERT INTO users(id,email,display_name,role) VALUES($1,'settings-other@example.invalid','Other','user')",
      [other],
    );
    await query(
      "INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES($1,'private-worker','synthetic-settings-hash',$2)",
      [worker, other],
    );
    await query(
      `INSERT INTO provider_instances(harness,id,kind,label,created_by,env)
      VALUES('codex','private-settings','native','Private',$1,
        json_array(json_object('name','PRIVATE_SETTING','value',$2)))`,
      [other, "x".repeat(65536)],
    );
    await query(
      `INSERT INTO provider_instance_workers(harness,instance_id,worker_id,enabled)
      VALUES('codex','native',$1,true),('codex','private-settings',$1,true)`,
      [worker],
    );

    const listed = await gateway.runtime.runPromise(InstanceStore.use((s) => s.list(gateway.userId)));
    expect(listed.some((i) => i.id === "private-settings")).toBe(false);
    expect(listed.flatMap((i) => i.workers).some((w) => w.workerId === worker)).toBe(false);
    expect(
      listed
        .find((i) => i.harness === Provider.CODEX && i.id === "native")
        ?.workers.some((w) => w.workerId === gateway.workerId),
    ).toBe(true);

    const privateView = await gateway.runtime.runPromise(InstanceStore.use((s) => s.list(other)));
    expect(privateView.find((i) => i.id === "private-settings")?.workers.map((w) => w.workerId)).toEqual([worker]);
  });
});
