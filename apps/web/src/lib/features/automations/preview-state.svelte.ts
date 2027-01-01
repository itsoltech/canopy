import { sample } from "@canopy/domain/automation-choices";
import { normalizeEvent, eventJson, type Scenario } from "@canopy/domain/automation-testing";
import type { FlowEvent, Trigger } from "@canopy/domain/automations";

export class PreviewState {
  readonly trigger: Trigger;
  values = $state<FlowEvent>(sample({ kind: "manual" }));
  selected = $state.raw<Scenario>();
  source = $state("Sample data");
  event = $derived.by(() => normalizeEvent(this.trigger, this.values));
  json = $derived.by(() => eventJson(this.trigger, this.event));
  original = $state("");
  edited = $derived(this.json !== this.original);

  constructor(trigger: Trigger) {
    this.trigger = trigger;
    this.apply(sample(trigger), "Sample data");
  }

  apply(values: FlowEvent, source: string, scenario?: Scenario) {
    this.values = values;
    this.selected = scenario;
    this.source = source;
    this.original = eventJson(this.trigger, values);
  }

  reset() {
    this.apply(sample(this.trigger), "Sample data");
  }
}
