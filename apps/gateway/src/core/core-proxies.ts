import { coreBackgroundFailure } from "./core-broadcast.ts";
import { afterDatabaseCommit } from "../database-runner.ts";
import { ui } from "@canopy/contracts";
import { create } from "@bufbuild/protobuf";
import type { GatewayCore } from "./core.ts";
import { coreState } from "./core-context.ts";
import { coreConfigsChanged, coreInstances } from "./core-providers.ts";

export interface CoreProxyMethods {
  listProxies(): Promise<ui.Proxy[]>;
  saveProxy(request: ui.SaveProxyRequest): Promise<ui.Proxy>;
  deleteProxy(request: ui.ProxyIdRequest): Promise<void>;
  testProxy(request: ui.ProxyIdRequest): Promise<ui.TestProxyResponse>;
  refreshProxyAccounts(request: ui.RefreshProxyAccountsRequest): Promise<ui.ProxyAccounts>;
  setProxyAccountPlan(request: ui.SetProxyAccountPlanRequest): Promise<ui.ProxyAccounts>;
  moveInstanceToProxy(request: ui.MoveInstanceToProxyRequest): Promise<ui.ProviderInstance>;
}

export const coreProxyMethods: CoreProxyMethods = {
  async setProxyAccountPlan(this: GatewayCore, request) {
    const value = await coreInstances(this, (s) => s.setProxyAccountPlan(this[coreState].options.userId, request));
    this.hub.publishOverview(create(ui.OverviewUpdateSchema, { change: { case: "proxyAccounts", value } }));

    return value;
  },
  async listProxies(this: GatewayCore) {
    return coreInstances(this, (s) => s.listProxies(this[coreState].options.userId));
  },
  async saveProxy(this: GatewayCore, request) {
    const result = await coreInstances(this, (s) => s.saveProxy(this[coreState].options.userId, request));
    await coreConfigsChanged(this, result.changed);

    // A new key or URL reads again; the reply does not wait for the proxy.
    if (
      result.proxy.managementKeySet &&
      (request.managementKey !== undefined || request.baseUrl !== result.proxy.baseUrl)
    )
      afterDatabaseCommit(this[coreState].options.runtime, () => {
        void this.proxyAccounts
          .refresh(result.proxy.id, true)
          .catch(coreBackgroundFailure(this, "Could not refresh the changed proxy account"));
      });

    return result.proxy;
  },
  async deleteProxy(this: GatewayCore, request) {
    await coreInstances(this, (s) => s.deleteProxy(this[coreState].options.userId, request));
  },
  refreshProxyAccounts(this: GatewayCore, request) {
    return this.proxyAccounts.refresh(request.id, request.force);
  },
  testProxy(this: GatewayCore, request) {
    return coreInstances(this, (s) => s.testProxy(this[coreState].options.userId, request));
  },
  async moveInstanceToProxy(this: GatewayCore, request) {
    const result = await coreInstances(this, (s) => s.moveInstanceToProxy(this[coreState].options.userId, request));
    await coreConfigsChanged(this, result.changed);

    return coreInstances(this, (s) => s.get(result.harness, result.id));
  },
};
