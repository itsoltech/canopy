import { Provider } from "@canopy/contracts";
import { expect } from "bun:test";
import { nodeRef, qualifyId, splitId } from "@canopy/domain/computers";
import type { BotModel } from "../../../apps/gateway/src/bots/types.ts";
import { eventually, type TestGateway } from "./gateway.ts";

export async function createLinkedBot(gw: TestGateway, name: string) {
  return (
    await gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name,
        shape: "round",
        color: "#22aaff",
        provider: Provider.CODEX,
        providerInstance: "bot-fixture",
        model: "gpt-6.1-sol",
        approvalPolicy: "safe",
      },
    })
  ).bot!;
}

export async function checkLinkedWatchRevocation(
  a: TestGateway,
  b: TestGateway,
  sender: string,
  project: string,
  workspace: string,
  original: BotModel,
  setModel: (model: BotModel) => void,
) {
  const home = a.core.computers!.hello().nodeId;
  const peer = b.core.computers!.hello().nodeId;
  const bot = await createLinkedBot(a, "Incident reviewer");
  const receiver = bot.id;
  const configuration = bot.configuration!;

  const update = (enabled: boolean) =>
    a.api.updateBot({
      botId: receiver,
      configuration: {
        ...configuration,
        approvalPolicy: "full_auto",
        trustedRunPermissions: enabled,
      },
    });

  await update(true);
  setModel(async ({ turn, messages }) =>
    turn?.remote_recipient_ref && messages.at(-1)?.role !== "tool"
      ? {
          text: "",
          calls: [
            {
              id: "start",
              name: "start_thread",
              arguments: {
                project_id: qualifyId(project, peer),
                workspace_id: qualifyId(workspace, peer),
                provider: "codex",
                provider_instance: "native",
                title: "Pending incident",
                prompt: "Check the incident.",
              },
            },
          ],
        }
      : { text: "Acknowledged.", calls: [] },
  );
  b.worker.holdTurns = true;

  try {
    await b.core.linkedAgents.send(
      home,
      "send",
      { id: sender, kind: "bot", name: "Coordinator", hops: 1 },
      crypto.randomUUID(),
      { target: receiver, target_kind: "bot", prompt: "Start the remote investigation.", notify: false },
    );

    const [watch] = await eventually(
      () =>
        a.core.linkedAgents.query<{ call_id: string; target_id: string; result: { turn_id: string } }>(
          "SELECT call_id,target_id,result FROM computer_agent_calls WHERE actor_id=$1 AND operation='spawn' AND direction='outgoing' AND result IS NOT NULL",
          [receiver],
          { json: ["result"] },
        ),
      (rows) => rows.length > 0 && b.worker.started.has(splitId(rows[0]!.result.turn_id).id),
    );

    expect(watch).toBeDefined();
    const turnId = splitId(watch!.result.turn_id).id;
    const threadId = watch!.target_id;
    await update(false);

    const rejected = await b.worker.callTool({
      threadId,
      turnId,
      tool: "message_delegating_bot",
      args: { text: "Private update" },
    });

    expect(rejected.isError).toBe(true);
    expect(rejected.content).toContain("no longer has a return route");
    await b.worker.finish(threadId, turnId, "Private incident result.");
    expect(
      await eventually(
        () =>
          b.core.linkedAgents.query(
            "SELECT call_id FROM computer_agent_calls WHERE call_id=$1 AND direction='incoming' AND report_status<>'pending'",
            [watch!.call_id],
          ),
        (rows) => rows.length > 0,
      ),
    ).toEqual([{ call_id: watch!.call_id }]);
    expect(
      await a.core.linkedAgents.query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id=$2", [
        receiver,
        `report:${nodeRef(peer)}:${watch!.call_id}:${turnId}`,
      ]),
    ).toEqual([]);
  } finally {
    b.worker.holdTurns = false;
    setModel(original);
  }
}
