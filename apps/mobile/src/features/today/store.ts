import { File, Paths } from "expo-file-system";
import { DailyPlan, localDay, type PlanChange } from "@canopy/client-state/today-plan";
import { toast } from "../../ui/toast-store";

type PlanStatus = "loading" | "ready" | "readError" | "writeError";

type Snapshot = { plan: DailyPlan; status: PlanStatus };

/** A single writer per pairing. Keep only the thread IDs, order, dates and target on disk. */
export class MobilePlan {
  private state: Snapshot = { plan: new DailyPlan(null, new Date()), status: "loading" };
  private listeners = new Set<() => void>();
  private pending = Promise.resolve();
  private closed = false;
  private deleted = new Set<string>();

  constructor(private readonly scope: string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.state;

  private file(suffix = "") {
    return new File(Paths.document, `today-v1-${encodeURIComponent(this.scope)}.json${suffix}`);
  }

  private publish(plan: DailyPlan, status: PlanStatus) {
    if (this.closed) return;
    this.state = { plan, status };

    for (const listener of this.listeners) listener();
  }

  load() {
    this.publish(this.state.plan, "loading");
    this.pending = this.pending.then(async () => {
      if (this.closed) return;

      try {
        const file = this.file();
        const raw = file.exists ? await file.text() : null;
        const plan = new DailyPlan(raw, new Date());

        for (const id of this.deleted) plan.change({ action: "remove", id });
        this.deleted.clear();
        this.publish(plan, "ready");

        if (raw && raw !== plan.serialize()) this.save(plan);
      } catch {
        this.publish(this.state.plan, "readError");
      }
    });
  }

  private save(plan: DailyPlan) {
    if (this.closed) return;
    this.pending = this.pending.then(async () => {
      if (this.closed || plan !== this.state.plan) return;

      try {
        const temp = this.file(".pending");
        await temp.write(plan.serialize());
        await temp.move(this.file(), { overwrite: true });

        if (plan === this.state.plan && this.state.status === "writeError") this.publish(plan, "ready");
      } catch {
        if (this.closed || plan !== this.state.plan) return;

        if (this.state.status !== "writeError")
          toast("Could not save your plan on this device.", { label: "Try again", run: this.retry });
        this.publish(plan, "writeError");
      }
    });
  }

  retry = () => {
    if (this.state.status === "readError") this.load();
    else this.save(this.state.plan);
  };

  remove(id: string) {
    if (this.state.status === "loading" || this.state.status === "readError") this.deleted.add(id);
    else if (this.state.plan.entries.some((item) => item.id === id)) this.change({ action: "remove", id });
  }

  change = (change?: PlanChange) => {
    const { plan, status } = this.state;
    const now = new Date();

    if (this.closed || status === "loading" || status === "readError") return;

    if (!change && plan.date === localDay(now)) return;
    const next = new DailyPlan(plan.serialize(), now);

    if (change) next.change(change);
    this.publish(next, status);
    this.save(next);
  };

  async close() {
    this.closed = true;
    await this.pending;

    for (const file of [this.file(), this.file(".pending")]) if (file.exists) file.delete();
  }
}
