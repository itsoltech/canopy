import { create } from "@bufbuild/protobuf";
import { ProviderConfigurationMode, ProviderProfileKind, ui } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import type { T3Account } from "@canopy/domain/t3-settings";
import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { coreInstances } from "../core/core-providers.ts";
import { storedProvider } from "../store/instance-config.ts";
import { coreModelCatalogs, corePublishModels } from "../core/core-models.ts";
import { libraryReceipt, type LibraryRow } from "./library-store.ts";
import { t3InstanceId } from "./t3-settings.ts";

/** Compare the stored definition and its worker overrides. Credentials and volatile worker reports never leave the database. */
async function fingerprint(core: GatewayCore, row: LibraryRow, account: T3Account, id: string) {
  const [record] = await core.imports.sql(
    (sql) => sql<{ fingerprint: string; created_at: string }>`
    SELECT extract(epoch FROM p.created_at)::text AS created_at, md5(jsonb_build_array(to_jsonb(p),(SELECT jsonb_agg(to_jsonb(w) ORDER BY w.worker_id)
      FROM provider_instance_workers w WHERE w.harness=p.harness AND w.instance_id=p.id))::text) AS fingerprint
    FROM provider_instances p WHERE p.harness=${account.harness} AND p.id=${id} AND p.created_by=${row.owner_user_id}::uuid`,
  );

  return record;
}

export async function saveT3Account(core: GatewayCore, row: LibraryRow, account: T3Account, undo: boolean) {
  const id = t3InstanceId(row.worker_id, row.root_id, account.instance);
  const harness = providerOf(account.harness);
  const mark = (status: string) => core.imports.sql(libraryReceipt(row, status));

  if (undo) {
    const current = await fingerprint(core, row, account, id);

    if (!current) return mark("undone");

    if (current.fingerprint !== row.target["fingerprint"]) return mark("kept");
    const settings = await core.settings();

    const inUse = [settings.user?.threadDefaults, ...settings.projects.map((p) => p.threadDefaults)].some(
      (d) =>
        (d?.provider === harness && d.providerProfileId === id) ||
        (d?.advisor?.provider === harness && d.advisor.providerProfileId === id),
    );

    const generation = settings.user?.textGeneration;
    const instance = await coreInstances(core, (s) => s.get(account.harness, id, row.owner_user_id));

    const scheduled = await core.imports.sql(
      (sql) =>
        sql`SELECT 1 FROM schedules WHERE target='new_thread' AND status IN ('active','paused') AND new_thread->>'provider'=${storedProvider(account.harness)} AND new_thread->>'providerProfileId'=${id} LIMIT 1`,
    );

    if (
      scheduled.length ||
      inUse ||
      (generation?.provider === harness && generation.profileId === id) ||
      instance.threadCount
    )
      return mark("kept");
    await core.deleteProviderInstance(
      create(ui.DeleteProviderInstanceRequestSchema, { harness, id, expectedRevision: instance.revision }),
    );

    return mark("undone");
  }

  await core.saveProviderInstance(
    create(ui.SaveProviderInstanceRequestSchema, {
      create: true,
      harness,
      id,
      label: account.label,
      accentColor: account.accent,
      kind: ProviderProfileKind.NATIVE,
      allWorkers: false,
      workerIds: account.enabled ? [row.worker_id] : [],
    }),
  );

  if (account.home) {
    // The local path belongs to the source computer. The global definition carries no machine-specific path.
    await core.setInstanceWorker(
      create(ui.SetInstanceWorkerRequestSchema, {
        harness,
        id,
        workerId: row.worker_id,
        enabled: account.enabled,
        overrides: {
          homePath: account.home,
          userConfiguration: {
            mode: ProviderConfigurationMode.ISOLATED,
            sourcePath: account.harness === "claude" ? account.home : "",
          },
        },
      }),
    );
  }

  if (account.custom.length || account.hidden.length || account.favorites.length) {
    await coreInstances(core, (s) =>
      s.setModels(
        row.owner_user_id,
        create(ui.SetInstanceModelsRequestSchema, {
          harness,
          id,
          models: { custom: [...account.custom], favorites: [...account.favorites], hidden: [...account.hidden] },
        }),
      ),
    );
    core[coreState].actions.defer(async () => corePublishModels(core, await coreModelCatalogs(core)));
  }

  const saved = await fingerprint(core, row, account, id);

  if (!saved) throw new Error("The new provider instance could not be verified.");
  await core.imports.sql(
    libraryReceipt(row, "done", {
      target: {
        instanceId: id,
        sourceInstance: account.instance,
        harness: account.harness,
        fingerprint: saved.fingerprint,
        createdAt: saved.created_at,
      },
      detail: account.enabled ? "Added to Providers on the source computer" : "Added to Providers, disabled",
    }),
  );
}
