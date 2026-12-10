import type { SettingsSection } from "@canopy/ui/settings";
import type { PluginPackage } from "../installation/package.ts";

export const pluginsSettingsPath = "/settings/plugins";

export function pluginSettingsHref(id: string): string {
  return `${pluginsSettingsPath}/${encodeURIComponent(id)}`;
}

export function hasPluginSettings({ manifest }: PluginPackage): boolean {
  const { settings, desktopWidget } = manifest.contributions;

  return Boolean(settings?.fields.length || desktopWidget);
}

export interface PluginSettingsSection extends SettingsSection {
  readonly pluginId: string;
  readonly duplicateName: boolean;
}

export function isPluginSettingsSection(section: SettingsSection): section is PluginSettingsSection {
  return "pluginId" in section;
}

export function pluginSettingsSections(active: readonly PluginPackage[]): PluginSettingsSection[] {
  const plugins = active.filter(hasPluginSettings);

  return plugins.map(({ manifest }) => {
    const { id, name, contributions } = manifest;

    return {
      href: pluginSettingsHref(id),
      label: name,
      icon: "code-bracket",
      group: "Plugin settings",
      pluginId: id,
      duplicateName: plugins.some((other) => other.manifest.id !== id && other.manifest.name === name),
      keywords: [
        "plugin settings",
        id,
        ...(contributions.settings?.fields.map(({ label, description }) => [label, description].join(" ")) ?? []),
        contributions.desktopWidget && "desktop widget placement display horizontal vertical position",
      ]
        .filter(Boolean)
        .join(" "),
    };
  });
}
