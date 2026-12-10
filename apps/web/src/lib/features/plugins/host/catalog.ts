import { productPluginComponents } from "./catalog-product.ts";

const components = {
  ...productPluginComponents,
  "app.content": "Application content additions",
  "navigation.sidebar": "Sidebar",
  "navigation.sidebarMark": "Sidebar decoration",
  "threads.listRow": "Thread row",
  "threads.composerBody": "Message editor additions",
};

const layers = {
  "app.window": "Application window",
  "app.content": "Application content",
  "navigation.sidebar": "Sidebar",
};

export type PluginComponentTarget = keyof typeof components;

export type PluginLayerTarget = keyof typeof layers;

function label(catalog: Readonly<Record<string, string>>, target: string): string | undefined {
  return Object.hasOwn(catalog, target) ? catalog[target] : undefined;
}

export const pluginComponentTargetLabel = (target: string) => label(components, target);
export const pluginLayerTargetLabel = (target: string) => label(layers, target);
