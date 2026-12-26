import { maxResearchRounds, researchSummary } from "@canopy/domain/autoresearch";
import { Schema } from "effect";
import { listResearch, researchHeader, researchHistory } from "../store/autoresearch.ts";
import {
  exportTrials,
  markResearchTrial,
  researchTrials,
  singleMessageTrials,
  trialDelta,
} from "../store/autoresearch-trials.ts";
import { readState } from "./autoresearch-state.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

const parseSummary = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ run: researchSummary })));
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxResearchRounds }));
const after = Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: maxResearchRounds }));

const parseHistory = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ before: Schema.String.check(Schema.isMaxLength(128)) })),
);

const parsePage = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      revision: Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: Number.MAX_SAFE_INTEGER })),
      after,
      until: Schema.optional(index),
    }),
  ),
);

const parseExport = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ after, until: index })));

const parseDetails = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({ indices: Schema.Array(index).check(Schema.isMinLength(1), Schema.isMaxLength(12)) }),
  ),
);

const parseMark = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ index, marked: Schema.Boolean })));

function read<T>(parse: (json: string) => T, json: string) {
  try {
    if (json.length <= 1024) return parse(json);
  } catch {
    // Decoder errors can contain the raw request.
  }

  throw new InvalidError(
    parse === parseDetails ? "Choose between 1 and 12 rounds." : "Check the research selection and try again.",
  );
}

export async function researchList(core: GatewayCore, action: string, json: string) {
  const { actions, options } = core[coreState];

  if (action === "list") {
    const rows = await actions.run(listResearch(options.userId, false));

    return rows.map((row) => parseSummary(row.stateJson).run);
  }

  const { before } = read(parseHistory, json);

  if (before && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z\|[a-f0-9-]{36}$/i.test(before))
    throw new InvalidError("Refresh the research list.");
  const rows = await actions.run(researchHistory(options.userId, before));

  return {
    runs: rows.slice(0, 50).map((row) => parseSummary(row.stateJson).run),
    next: rows.length > 50 ? rows[49]!.cursor : "",
  };
}

export async function readResearch(core: GatewayCore, id: string, action: string, json: string) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  if (action === "mark") {
    const selection = read(parseMark, json);

    const found = await actions.transaction(() =>
      actions.run(markResearchTrial(userId, id, selection.index, selection.marked)),
    );

    if (!found) throw new InvalidError("Round not found. Refresh the run.");

    return {};
  }

  if (action === "sync") {
    const page = read(parsePage, json);
    const delta = await actions.run(trialDelta(userId, id, page.revision, page.after, page.until ?? maxResearchRounds));

    if (!delta) throw new InvalidError("Research run not found. Refresh the list.");
    const { revision, stateJson, trials, more } = delta;

    if (page.revision === revision) return { revision, more: false };

    if (page.revision > revision) throw new InvalidError("Refresh this run to load the restored history.");
    const { run } = readState(stateJson);

    return { revision, run: { ...run, trials }, more };
  }

  const row = await actions.run(researchHeader(userId, id));

  if (!row) throw new InvalidError("Research run not found. Refresh the list.");

  if (action === "details") {
    const { indices } = read(parseDetails, json);

    return actions.run(researchTrials(userId, id, indices));
  }

  if (action === "export") {
    const page = read(parseExport, json);

    return actions.run(exportTrials(userId, id, page.after, page.until));
  }

  const { run } = readState(row.stateJson);

  const trials = await actions.run(singleMessageTrials(userId, id));

  if (!trials) throw new InvalidError("Open this run in an updated Canopy app to browse all rounds.");

  return { ...run, trials };
}
