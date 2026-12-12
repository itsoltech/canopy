import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { page } from "$app/state";
import { replaceState } from "$app/navigation";
import type { OverviewState } from "#lib/features/overview/overview-state.svelte.ts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

type Change = NonNullable<MessageInitShape<typeof ui.ChangeReleasePlanRequestSchema>["change"]>;

export type DialogAction =
  | { kind: "create" }
  | { kind: "rename" | "confirm" | "delete"; plan: ui.ReleasePlan }
  | { kind: "edit"; plan: ui.ReleasePlan; condition?: ui.ReleaseCondition }
  | { kind: "remove"; plan: ui.ReleasePlan; condition: ui.ReleaseCondition };

const path = "/api/release-plans";

const explanation = (cause: unknown) =>
  cause instanceof HttpError && [400, 401, 403, 404, 409, 426].includes(cause.status)
    ? cause.message
    : "Could not reach releases. Check the connection and refresh.";

export class ReleaseBoard {
  data = $state.raw<ui.ReleasePlans>();
  plan = $derived(this.data?.selected);
  dialog = $state.raw<DialogAction>();
  saving = $state(false);
  loading = $state(false);
  error = $state("");
  dialogError = $state("");
  #read?: AbortController;
  #lifetime = new AbortController();

  // Refresh while the page is visible. Thread events also catch changes between periodic owner reads.
  connect(overview: OverviewState) {
    const refresh = () => {
      if (!document.hidden && !this.loading && !this.saving) void this.load();
    };

    const timer = setInterval(refresh, 15_000);
    let queued: ReturnType<typeof setTimeout> | undefined;

    const stop = overview.subscribe(({ change }) => {
      if (change.case === "thread") {
        if (!this.plan?.conditions.some((c) => c.threadId === change.value.id)) return;
      } else if (change.case !== "project" && change.case !== "worker" && change.case !== "workerRemoved") return;

      if (!queued)
        queued = setTimeout(() => {
          queued = undefined;
          refresh();
        }, 500);
    });

    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    void this.load(page.url.searchParams.get("id") ?? "");

    return () => {
      this.#lifetime.abort();
      this.#read?.abort();
      stop();
      clearTimeout(queued);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }

  #show(data: ui.ReleasePlans) {
    this.data = data;
    this.error = "";
    const id = this.plan?.id;
    const url = new URL(page.url.href);

    if (url.searchParams.get("id") === (id ?? null)) return;

    if (id) url.searchParams.set("id", id);
    else url.searchParams.delete("id");
    void replaceState(url, page.state);
  }

  async load(id = this.plan?.id ?? "") {
    if (this.saving) return;
    this.#read?.abort();
    const controller = new AbortController();
    this.#read = controller;
    this.loading = true;

    try {
      const result = await requestJson(
        "GET",
        path + "?id=" + encodeURIComponent(id),
        undefined,
        15_000,
        controller.signal,
      );

      if (!controller.signal.aborted) this.#show(decode(ui.ReleasePlansSchema, result));
    } catch (cause) {
      if (controller.signal.aborted) return;
      this.error = explanation(cause);
      this.data = undefined;
      this.dialog = undefined;
    } finally {
      if (!controller.signal.aborted) this.loading = false;
    }
  }

  open(dialog: DialogAction) {
    this.dialogError = "";
    this.dialog = dialog;
  }

  async change(change: Change, plan = this.plan) {
    if (this.saving) return false;
    this.#read?.abort();
    this.loading = false;
    this.saving = true;
    this.dialogError = "";
    const schema = ui.ChangeReleasePlanRequestSchema;

    const body = create(schema, {
      ...(change.case !== "create" && plan && { releaseId: plan.id, revision: plan.revision }),
      change,
    });

    const { signal } = this.#lifetime;

    try {
      const result = await requestJson("POST", path, encode(schema, body), 40_000, signal);

      if (signal.aborted) return false;
      this.#show(decode(ui.ReleasePlansSchema, result));

      return true;
    } catch (cause) {
      if (signal.aborted) return false;

      if (cause instanceof HttpError && [401, 403, 404, 409].includes(cause.status)) {
        this.saving = false;
        await this.load();
      }

      if (!signal.aborted) {
        if (this.dialog) this.dialogError = explanation(cause);
        else this.error = explanation(cause);
      }

      return false;
    } finally {
      this.saving = false;
    }
  }
}
