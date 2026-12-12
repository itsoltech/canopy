import { create } from "@bufbuild/protobuf";
import { github, ItemSchema, type Item } from "@canopy/contracts";
import { checkLook } from "@canopy/domain/github-pr";
import type { SelectOption } from "#lib/shared/ui/listbox.ts";
import { toneClasses } from "../presentation.ts";

const State = github.AcceptanceState;

export function stateLook(state: github.AcceptanceState) {
  switch (state) {
    case State.CONFIRMED:
      return { label: "Confirmed", tone: toneClasses.success };
    case State.IN_PROGRESS:
      return { label: "In progress", tone: "text-sky-700 dark:text-sky-400" };
    case State.FAILED:
      return { label: "Failed", tone: toneClasses.danger };
    case State.OUTDATED:
      return { label: "Outdated", tone: toneClasses.warning };
    default:
      return { label: "No evidence", tone: "text-muted" };
  }
}

export function checkSource(check: github.PullRequestCheck) {
  const provider = check.provider || "GitHub";

  return check.runId ? `${provider} run ${check.runId}` : `${provider} ${check.nodeId}`;
}

export function artifactSource(source: github.AcceptanceArtifact) {
  if (source.visualId) return `Visual version ${source.version}`;

  return source.kind === "video" ? "Video" : "Image";
}

type Evidence = github.AcceptanceCriterion["evidence"];

export function selection(evidence: Evidence) {
  if (evidence.case === "check") return `check:${evidence.value.nodeId}`;

  if (evidence.case !== "artifact") return "";

  const { itemId, attachmentId, visualId, version } = evidence.value;

  return JSON.stringify([itemId, attachmentId, visualId, version]);
}

export interface EvidenceOption extends SelectOption {
  evidence: Evidence;
  preview?: Item;
}

export function publications(items: readonly Item[]) {
  const sources = new Map<string, EvidenceOption>();

  function add(preview: Item, title: string, kind: string, attachmentId = "", visualId = "", version = 0) {
    const source = create(github.AcceptanceArtifactSchema, {
      itemId: preview.itemId,
      title,
      kind,
      attachmentId,
      visualId,
      version,
    });

    const evidence = { case: "artifact", value: source } as const;
    const value = selection(evidence);
    sources.set(value, {
      evidence,
      value,
      preview,
      label: title || artifactSource(source),
      description: artifactSource(source),
      group: "Thread artifacts",
    });
  }

  for (const item of items) {
    const { content } = item;

    if (content.case === "visual") {
      const { title, visualId, version } = content.value;
      add(item, title, "visual", "", visualId, version);
    } else if (content.case === "publishedVideo") {
      const { caption, attachment } = content.value;

      if (attachment) add(item, caption || attachment.name, "video", attachment.id);
    } else if (content.case === "imageGallery") {
      for (const image of content.value.images) {
        const preview = create(ItemSchema, {
          ...item,
          content: { case: "imageGallery", value: { ...content.value, images: [image] } },
        });

        add(preview, image.caption || image.alt || image.name, "image", image.attachmentId);
      }
    }
  }

  return sources;
}

/** A visual can still have an older version on the gateway. Never substitute its current manifest. */
export function evidencePreview(sources: Map<string, EvidenceOption>, evidence: Evidence) {
  if (evidence.case !== "artifact") return;
  const exact = sources.get(selection(evidence))?.preview;
  const { itemId, visualId, version, title } = evidence.value;

  if (exact || !visualId) return exact;

  for (const { preview } of sources.values()) {
    if (preview?.itemId === itemId && preview.content.case === "visual" && preview.content.value.visualId === visualId)
      return create(ItemSchema, {
        itemId,
        content: { case: "visual", value: { visualId, version, title } },
      });
  }
}

export function choices(checks: github.PullRequestCheck[], sources: Map<string, EvidenceOption>): EvidenceOption[] {
  const options: EvidenceOption[] = [
    { value: "", label: "No evidence", evidence: { case: undefined } },
    ...sources.values(),
  ];

  for (const check of checks) {
    const evidence = { case: "check", value: check } as const;
    options.push({
      value: selection(evidence),
      evidence,
      label: check.name || check.nodeId,
      group: "CI checks",
      description: `${checkLook(check.state).label} · ${checkSource(check)}`,
    });
  }

  // Show identifiers only when two otherwise identical choices need disambiguation.
  const keyOf = (entry: EvidenceOption) => JSON.stringify([entry.group, entry.label, entry.description]);
  const counts = new Map<string, number>();

  for (const option of options) {
    const key = keyOf(option);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return options.map((entry) => {
    if (counts.get(keyOf(entry)) === 1) return entry;
    const { evidence } = entry;

    if (!evidence.case) return entry;

    const id =
      evidence.case === "check" ? evidence.value.nodeId : evidence.value.attachmentId || evidence.value.visualId;

    return { ...entry, suffix: id.slice(-8) };
  });
}

export function returnPrompt(pr: github.PullRequestRef, version: github.AcceptanceRevision) {
  const { decision, criteria, headSha } = version;

  if (decision.case !== "returned") return "";

  const selected = criteria.filter((item) => decision.value.criterionIds.includes(item.id));

  const lines = selected.map(({ state, requirement, evidence, headSha: linked }) => {
    const check = evidence.case === "check" ? evidence.value.name : "";
    const details = [stateLook(state).label, check, linked && linked !== headSha ? `checked at ${linked}` : ""];

    return `- ${requirement} (${details.filter(Boolean).join(", ")})`;
  });

  return [`Address these items for ${pr.repositoryName}#${pr.number} at ${headSha}.`, ...lines].join("\n");
}
