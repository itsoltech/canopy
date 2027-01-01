import { subscribeTime } from "#lib/shared/ticker.ts";
import { DailyPlan, localDay, planKey, type PlanChange } from "@canopy/client-state/today-plan";

class TodayPlan {
  #key = $state("");
  #plan = $state.raw<DailyPlan>();
  date = $derived(this.#plan?.date);
  today = $derived(this.#plan?.entries.filter((entry) => entry.day === this.#plan?.date) ?? []);
  later = $derived(this.#plan?.entries.filter((entry) => entry.day !== this.#plan?.date) ?? []);
  next = $derived(this.#plan?.next);
  limit = $derived(this.#plan?.limit ?? 3);
  unsaved = $state(false);

  get scope() {
    return this.#key;
  }

  connect(scope: string): () => void {
    this.#key = planKey(scope);
    this.#load();
    const refresh = () => this.#load();

    const read = (event: StorageEvent) => {
      if (event.key === this.#key || event.key === null) refresh();
    };

    // The shared ticker also wakes when a hidden tab becomes visible.
    const stop = subscribeTime((now) => {
      if (this.#plan?.date !== localDay(new Date(now))) refresh();
    }, 60_000);

    window.addEventListener("storage", read);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);

    return () => {
      stop();
      window.removeEventListener("storage", read);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      this.#key = "";
      this.#plan = undefined;
      this.unsaved = false;
    };
  }

  #load(change?: PlanChange): void {
    if (!this.#key) return;
    let raw: string | null;

    try {
      raw = this.unsaved ? (this.#plan?.serialize() ?? null) : localStorage.getItem(this.#key);
    } catch {
      this.unsaved = true;
      raw = this.#plan?.serialize() ?? null;
    }

    const plan = new DailyPlan(raw, new Date());

    if (change) plan.change(change);
    this.#plan = plan;

    if (!change) return;

    try {
      localStorage.setItem(this.#key, plan.serialize());
      this.unsaved = false;
    } catch {
      this.unsaved = true;
    }
  }

  forget(id: string) {
    if (this.#plan?.entries.some((entry) => entry.id === id)) this.remove(id);
  }

  add(id: string) {
    this.#load({ action: "add", id });
  }

  remove(id: string) {
    this.#load({ action: "remove", id });
  }

  setDone(id: string, done: boolean) {
    this.#load({ action: "complete", id, done });
  }

  move(id: string, direction: -1 | 1) {
    this.#load({ action: "move", id, direction });
  }

  defer(id: string) {
    this.#load({ action: "defer", id });
  }

  setLimit(value: number) {
    this.#load({ action: "target", value });
  }
}

export const todayPlan = new TodayPlan();
