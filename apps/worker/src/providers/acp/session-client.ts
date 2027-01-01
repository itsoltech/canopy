import { AcpClient, type SessionResult, type WireValue } from "@canopy/acp";
import { Schema } from "effect";
import { isString } from "../json.ts";

const modeChange = Schema.is(
  Schema.Struct({
    sessionId: Schema.String,
    update: Schema.Union([
      Schema.Struct({ sessionUpdate: Schema.Literal("current_mode_update"), currentModeId: Schema.String }),
      Schema.Struct({
        sessionUpdate: Schema.Literal("config_option_update"),
        configOptions: Schema.Array(Schema.JsonObject),
      }),
    ]),
  }),
);

// Some agents use the standard ACP mode URI, others return the short id.
const plan = (id: string) => /(?:^|#)plan$/iu.test(id);

/** Observe policy changes on receipt. The prompt consumer can still be journaling an earlier message,
 * and idle updates have no prompt consumer at all. */
export class SessionClient extends AcpClient {
  #sessionId: string | undefined;
  #legacyPlan = false;
  #configPlan = false;

  watchShellMode(sessionId: string) {
    this.#sessionId = sessionId;
  }

  bindShellMode(session: SessionResult) {
    // The agent can emit a mode change alongside the response to session/load.
    this.#sessionId = session.sessionId;
    this.#legacyPlan ||= plan(session.modes?.currentModeId ?? "");
    this.#configPlan ||=
      session.configOptions?.some(
        (row) => row.type === "select" && (row.category === "mode" || row.id === "mode") && plan(row.currentValue),
      ) ?? false;
  }

  get planMode() {
    return this.#legacyPlan || this.#configPlan;
  }

  protected override onNotification(method: string, params: WireValue | undefined) {
    super.onNotification(method, params);

    if (
      method !== "session/update" ||
      this.#sessionId === undefined ||
      !modeChange(params) ||
      (this.#sessionId && params.sessionId !== this.#sessionId)
    )
      return;
    const { update } = params;

    if (update.sessionUpdate === "current_mode_update") this.#legacyPlan = plan(update.currentModeId);
    else {
      const modes = update.configOptions.filter(
        (row) => row["category"] === "mode" || row["id"] === "mode" || row["configId"] === "mode",
      );

      if (modes.length)
        this.#configPlan = modes.some((row) => !isString(row["currentValue"]) || plan(row["currentValue"]));
    }
  }
}
