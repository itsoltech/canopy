import { expect, test } from "bun:test";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { consolidationPreflight } from "../../apps/gateway/src/migration/consolidation-inventory.ts";
import { startTestDatabase } from "./support/gateway.ts";

function seed(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const owner = Bun.randomUUIDv7();
    const other = Bun.randomUUIDv7();
    const worker = Bun.randomUUIDv7();
    const foreignWorker = Bun.randomUUIDv7();
    const sharedWorker = Bun.randomUUIDv7();
    const project = Bun.randomUUIDv7();
    const foreignProject = Bun.randomUUIDv7();
    const workspace = Bun.randomUUIDv7();
    const foreignWorkspace = Bun.randomUUIDv7();
    const thread = Bun.randomUUIDv7();
    const foreignThread = Bun.randomUUIDv7();
    const side = Bun.randomUUIDv7();
    const moved = Bun.randomUUIDv7();
    const deleted = Bun.randomUUIDv7();
    const bot = Bun.randomUUIDv7();
    const foreignBot = Bun.randomUUIDv7();
    const turn = Bun.randomUUIDv7();
    const attachment = Bun.randomUUIDv7();
    const schedule = Bun.randomUUIDv7();
    const newThreadSchedule = Bun.randomUUIDv7();
    const move = Bun.randomUUIDv7();
    const transfer = Bun.randomUUIDv7();
    const moveFiles = Bun.randomUUIDv7();
    const node = "a".repeat(64);
    const peer = "b".repeat(64);
    const relay = "c".repeat(64);
    const foreignPeer = "d".repeat(64);
    const remoteParentRef = `${Bun.randomUUIDv7()}~${peer.slice(0, 16)}`;
    const privateBytes = Buffer.from("private fixture");
    yield* sql`INSERT INTO users(id,email,display_name,role) VALUES
      (${owner},'source@example.test','Owner','user'),(${other},'other@example.test','Other','user')`;
    yield* sql`INSERT INTO computer_identity(owner_user_id,node_id,name,certificate,private_key)
      VALUES(${owner},${node},'Source','certificate fixture',${privateBytes})`;
    yield* sql`INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint,status) VALUES
      (${owner},${peer},'Peer','peer certificate fixture','peer fingerprint fixture','unreachable'),
      (${other},${foreignPeer},'Foreign peer','foreign cert','foreign fingerprint','connected')`;
    yield* sql`INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint,via_node_id,relay_role)
      VALUES(${owner},${relay},'Relayed','','',${peer},'both')`;
    yield* sql`INSERT INTO workers(id,owner_user_id,name,credential_hash,revoked_at) VALUES
      (${worker},${owner},'Execution worker','worker credential fixture',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')),
      (${sharedWorker},NULL,'Shared worker','shared credential fixture',NULL),
      (${Bun.randomUUIDv7()},NULL,'Unrelated worker','unrelated credential fixture',NULL),
      (${foreignWorker},${other},'Foreign worker','foreign credential fixture',NULL)`;
    yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES
      (${project},${owner},'Source project','source-project'),
      (${foreignProject},${other},'Foreign project','foreign-project')`;
    yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES
      (${workspace},${project},${worker},'/private-fixture-root'),
      (${foreignWorkspace},${foreignProject},${foreignWorker},'/foreign'),
      (${Bun.randomUUIDv7()},${project},${sharedWorker},'/shared')`;

    for (const id of [thread, moved, deleted])
      yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,worker_id,workspace_id,cwd,status,provider_thread_id)
        VALUES(${id},${project},${owner},'main',${id},'worker','codex',${worker},
          ${workspace},'/private-fixture-root','idle',${`private-session-${id}`})`;

    yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,worker_id,workspace_id,cwd)
      VALUES(${foreignThread},${foreignProject},${other},'main',${foreignThread},
        'worker','codex',${foreignWorker},${foreignWorkspace},'/foreign')`;
    yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,parent_thread_id,depth,runtime,provider,
        worker_id,workspace_id,cwd,status,remote_parent_ref,remote_parent_kind)
      VALUES(${side},${project},${owner},'side',${thread},${thread},1,
        'worker','codex',${worker},${workspace},'/private-fixture-root','idle',${remoteParentRef},'thread')`;
    yield* sql`UPDATE threads SET deleted_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'),moved_to=${peer} WHERE id=${moved}`;
    yield* sql`UPDATE threads SET deleted_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now') WHERE id=${deleted}`;
    yield* sql`INSERT INTO computer_redirects(owner_user_id,kind,item_id,from_node_id,home_node_id,basis,moved_at)
      VALUES(${owner},'thread',${moved},${node},${peer},'local_move',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))`;
    yield* sql`INSERT INTO computer_moves(owner_user_id,id,role,peer_node_id,kind,item_id,state,payload)
      VALUES(${owner},${move},'target',${peer},'thread',${Bun.randomUUIDv7()},'prepared',${privateBytes})`;

    yield* sql`INSERT INTO computer_mirror_state(owner_user_id,origin_node_id) VALUES
      (${owner},${peer}),(${other},${foreignPeer})`;
    yield* sql`INSERT INTO computer_mirror_threads(owner_user_id,origin_node_id,generation,thread_id,snapshot,thread_metadata)
      SELECT owner_user_id,origin_node_id,generation,${moved},${privateBytes},${privateBytes} FROM computer_mirror_state
      UNION ALL SELECT owner_user_id,origin_node_id,canopy_random_uuid(),${thread},${privateBytes},${privateBytes}
        FROM computer_mirror_state`;
    yield* sql`INSERT INTO computer_mirror_bots(owner_user_id,origin_node_id,bot_id,snapshot)
      VALUES(${owner},${peer},${bot},${privateBytes})`;
    yield* sql`INSERT INTO config_items(owner_user_id,kind,global_id,home_node_id,revision)
      VALUES(${owner},'worker',${Bun.randomUUIDv7()},${peer},1)`;

    yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input)
      VALUES(${turn},${thread},1,'queued','user',${owner},'{}')`;
    const sha = Bun.SHA256.hash(privateBytes, "hex");
    yield* sql`INSERT INTO blobs(sha256,size_bytes,data) VALUES(${sha},${privateBytes.length},${privateBytes})`;
    yield* sql`INSERT INTO attachments(id,owner_user_id,thread_id,turn_id,sha256,name,mime_type,kind,size_bytes) VALUES
      (${attachment},${owner},${thread},${turn},${sha},'private.txt','text/plain','file',${privateBytes.length}),
      (${Bun.randomUUIDv7()},${other},NULL,NULL,${sha},'foreign.txt','text/plain','file',${privateBytes.length})`;
    yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES
      (${bot},${owner},'bot',json_object('workerId',${worker}),'codex','native'),
      (${foreignBot},${other},'foreign','{}','codex','native')`;
    yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input)
      VALUES(${Bun.randomUUIDv7()},${bot},'bot-turn','private prompt fixture'),
      (${Bun.randomUUIDv7()},${foreignBot},'other-turn','foreign prompt fixture')`;
    yield* sql`INSERT INTO schedules(id,thread_id,project_id,kind,prompt,run_at,next_run_at,created_by_user_id,lease_until)
      VALUES(${schedule},${thread},${project},'once','private prompt fixture',
        strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'),strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'),${owner},strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 hour'))`;
    yield* sql`INSERT INTO schedules(id,project_id,target,new_thread,status,kind,prompt,run_at,created_by_user_id)
      VALUES(${newThreadSchedule},${project},'new_thread',json_object('workspaceId',${workspace}),
        'paused','once','private prompt fixture',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'),${owner})`;
    yield* sql`INSERT INTO worker_commands(id,worker_id,thread_id,kind,payload,expires_at)
      VALUES(${Bun.randomUUIDv7()},${worker},${thread},'startTurn',${privateBytes},strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 hour'))`;
    yield* sql`INSERT INTO worker_commands(id,worker_id,kind,payload,expires_at)
      VALUES(${Bun.randomUUIDv7()},${foreignWorker},'runBotTurn',${privateBytes},strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 hour'))`;
    // A thread moved between this gateway's workers that has not released its packages yet, and the files of a
    // linked computer's move still held here (docs/thread-transfers.md).
    yield* sql`INSERT INTO thread_transfers(owner_user_id,id,thread_id,family,source_worker_id,target_worker_id,
        source_workspace_id,target_workspace_id,source_cwd,state)
      VALUES(${owner},${transfer},${thread},json_array(${thread}),${worker},
        ${sharedWorker},${workspace},${workspace},'/private-fixture-root','committed')`;
    yield* sql`INSERT INTO computer_move_files(owner_user_id,move_id,peer_node_id,token,workspace_id,worker_id,state)
      VALUES(${owner},${moveFiles},${peer},${Bun.randomUUIDv7()},${workspace},
        ${worker},'receiving')`;

    return {
      owner,
      other,
      worker,
      sharedWorker,
      project,
      workspace,
      thread,
      side,
      moved,
      deleted,
      bot,
      attachment,
      schedule,
      newThreadSchedule,
      move,
      transfer,
      moveFiles,
      node,
      peer,
      relay,
      remoteParentRef,
    };
  });
}

test("consolidation preflight inventories one source without adopting mirrors or other owners", async () => {
  const db = await startTestDatabase();
  const runtime = ManagedRuntime.make(db.layer);

  try {
    const f = await runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.withTransaction(seed(sql))));
    const preflight = consolidationPreflight(f.owner);
    const result = await runtime.runPromise(preflight);
    expect(result.source).toEqual({ nodeId: f.node, ownerUserId: f.owner, name: "Source" });
    expect(result.home.projects.map((p) => p.id)).toEqual([f.project]);
    expect(result.home.threads.map((t) => t.id)).toEqual([f.thread, f.side, f.deleted].sort());
    expect(result.home.threads.find((t) => t.id === f.thread)).toMatchObject({
      workerId: f.worker,
      workspaceId: f.workspace,
      projectId: f.project,
      hasProviderSession: true,
      key: [f.node, f.owner, "thread", f.thread],
    });
    expect(result.home.threads.find((t) => t.id === f.side)).toMatchObject({
      parentThreadId: f.thread,
      rootThreadId: f.thread,
      remoteParentRef: f.remoteParentRef,
      remoteParentKind: "thread",
    });
    expect(result.home.threads.find((t) => t.id === f.deleted)?.deleted).toBe(true);
    expect(result.home.bots).toEqual([
      {
        id: f.bot,
        workerId: f.worker,
        key: [f.node, f.owner, "bot", f.bot],
        archived: false,
        deleted: false,
      },
    ]);
    expect(result.home.schedules).toMatchObject([
      { id: f.schedule, threadId: f.thread, projectId: f.project, workspaceId: null },
      { id: f.newThreadSchedule, threadId: null, projectId: f.project, workspaceId: f.workspace },
    ]);
    expect(result.home.attachments).toEqual([
      { id: f.attachment, threadId: f.thread, botId: null, key: [f.node, f.owner, "attachment", f.attachment] },
    ]);
    expect(result.home.workers.map(({ id, revoked }) => ({ id, revoked }))).toEqual([{ id: f.worker, revoked: true }]);
    expect(result.sharedWorkers.map((w) => w.id)).toEqual([f.sharedWorker]);
    expect(result.peers).toEqual([
      {
        nodeId: f.peer,
        name: "Peer",
        viaNodeId: null,
        lastKnownStatus: "unreachable",
        mirroredThreads: 1,
        mirroredBots: 1,
        mirroredWorkers: 1,
      },
      {
        nodeId: f.relay,
        name: "Relayed",
        viaNodeId: f.peer,
        lastKnownStatus: "unreachable",
        mirroredThreads: 0,
        mirroredBots: 0,
        mirroredWorkers: 0,
      },
    ]);
    expect(result.redirects).toEqual([
      { kind: "thread", itemId: f.moved, fromNodeId: f.node, homeNodeId: f.peer, basis: "local_move" },
    ]);
    expect(result.blockers).toEqual([
      { kind: "bot", id: f.bot, reason: "active_work" },
      { kind: "bot", id: f.bot, reason: "worker_unavailable" },
      { kind: "move", id: f.move, reason: "unfinished_move" },
      { kind: "move", id: f.transfer, reason: "unfinished_move" },
      { kind: "move", id: f.moveFiles, reason: "unfinished_move" },
      { kind: "schedule", id: f.schedule, reason: "leased" },
      { kind: "thread", id: f.thread, reason: "active_work" },
      { kind: "thread", id: f.thread, reason: "commands_pending" },
      { kind: "thread", id: f.thread, reason: "worker_unavailable" },
      { kind: "thread", id: f.side, reason: "worker_unavailable" },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/private|certificate|credential|fingerprint|Foreign/);
    expect(await runtime.runPromise(preflight)).toEqual(result);
    await expect(runtime.runPromise(consolidationPreflight(f.other))).rejects.toThrow(
      "Linked computer identity not found",
    );
  } finally {
    await runtime.dispose();
    await db.stop();
  }
}, 60_000);
