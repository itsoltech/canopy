import type {
  CreativeField,
  CreativeInspection,
  CreativeLayer,
  CreativeTarget,
  CreativeValues,
} from "@canopy/domain/creative-preview";
import type { ClipTiming } from "./clip-time.ts";

type Numeric = Exclude<CreativeField, "text">;

type Inputs = Partial<Record<Numeric, number | null>> & { text?: string };

export const fieldLabels = {
  text: "Text",
  fontSize: "Font size (px)",
  left: "Left (px)",
  top: "Top (px)",
  from: "Local start",
  durationInFrames: "Duration",
};

function valid(key: Numeric, value: number) {
  if (key === "durationInFrames") return Number.isSafeInteger(value) && value > 0;

  if (key === "from") return Number.isSafeInteger(value);

  return Number.isFinite(value) && (key !== "fontSize" || value >= 0);
}

export class LayerDraft {
  fields = $state<Inputs>({});
  readonly alternatives: readonly CreativeTarget[];
  target = $state.raw<CreativeTarget>();
  constructor(
    readonly layer: CreativeLayer,
    readonly row: number,
    readonly inspection: CreativeInspection,
  ) {
    this.alternatives = inspection.targets.filter((item) => item.editable.length);
    this.reset(this.alternatives.find((item) => item.editable.includes("text")) ?? this.alternatives[0]);
  }

  reset(target = this.target) {
    this.target = target;
    this.fields = { ...target?.values };
  }

  get changes(): CreativeValues | undefined {
    const target = this.target;

    if (!target) return;
    const changes: Partial<Record<Numeric, number>> & { text?: string } = {};

    for (const key of target.editable) {
      if (key === "text") {
        if (this.fields.text !== undefined && this.fields.text !== target.values.text) changes.text = this.fields.text;
        continue;
      }

      const value = this.fields[key] ?? undefined;

      if (value === target.values[key]) continue;

      if (value === undefined || !valid(key, value)) return;
      changes[key] = value;
    }

    return changes;
  }

  get dirty() {
    const changes = this.changes;

    return !changes || Object.keys(changes).length > 0;
  }

  get timing(): ClipTiming | undefined {
    const { layer, target, changes } = this;

    if (!target || !changes) return;
    const move = target.editable.includes("from");
    const trim = target.editable.includes("durationInFrames");

    if (!move && !trim) return;

    // Sequence.from is relative to its parent, whereas the timeline uses composition frames.
    const delta = changes.from === undefined ? 0 : changes.from - (target.values.from ?? 0);
    const from = layer.from + delta;
    const to = from + (changes.durationInFrames ?? layer.durationInFrames);

    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return;

    return { layer, from, to, move, trim };
  }

  setTime(from: number, to: number) {
    const original = this.timing;

    if (!original) return;

    if (original.move && original.from !== from)
      this.fields.from = (this.target?.values.from ?? 0) + (from - this.layer.from);

    // A move should never shorten a sequence clipped by its parent.
    if (original.trim && original.to - original.from !== to - from)
      this.fields.durationInFrames =
        to - from === this.layer.durationInFrames ? (this.target?.values.durationInFrames ?? null) : to - from;
  }
}
