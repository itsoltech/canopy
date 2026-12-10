import type { JsonObject } from "@bufbuild/protobuf";
import { NETWORK_ACCESS_PURPOSE, type SettingsGuideArgs } from "@canopy/domain";
import { rendererDestinations } from "@canopy/domain/design/renderer-destinations";
import { CANOPY_VERSION, releaseChannel } from "@canopy/domain/release/version";
import {
  activityNotchSettingsPath,
  rendererSettingsNavigation,
  matchesSettingsSection,
  settingsSectionEnabled,
  settingsSearchWords,
  settingsSectionMethods,
  settingsSections,
  type SettingsSection,
} from "@canopy/domain/design/settings";

function normalizedQuery(value: string) {
  return settingsSearchWords(value).join(" ");
}

function suggestions(entries: readonly Pick<SettingsSection, "label" | "keywords">[], query: string) {
  return query ? entries.flatMap((entry) => (matchesSettingsSection(entry, query) ? [entry.label] : [])) : [];
}

export function findCanopySettings(
  { query, client, client_version }: SettingsGuideArgs,
  version = CANOPY_VERSION,
): JsonObject {
  const reference = { version, channel: releaseChannel(version) };
  const clientVersion = client_version?.trim();
  const sectionQuery = normalizedQuery(query);
  const sectionContext = sectionQuery === "network access" ? { section_purpose: NETWORK_ACCESS_PURPOSE } : {};

  if (!client || !clientVersion)
    return {
      status: "unconfirmed",
      ...sectionContext,
      reason: "The client's platform and exact Canopy app version are required to verify a section.",
      missing: [...(!client ? ["client"] : []), ...(!clientVersion ? ["client_version"] : [])],
    };

  if (releaseChannel(clientVersion) === "development")
    return {
      status: "unconfirmed",
      ...sectionContext,
      reason: "The reported version does not identify a published client build.",
    };

  if (clientVersion !== version)
    return {
      status: "unconfirmed",
      ...sectionContext,
      reference,
      reason: "This catalogue cannot verify a Settings path for a different client build.",
    };

  const renderer = client === "web" || client === "desktop";
  const destinations = renderer ? rendererDestinations : [];

  const moved = destinations.find(
    ({ label, legacyLabel, path }) =>
      normalizedQuery(label) === sectionQuery ||
      (legacyLabel !== undefined && normalizedQuery(legacyLabel) === sectionQuery) ||
      normalizedQuery(path.join(" ")) === sectionQuery,
  );

  if (moved)
    return {
      status: "moved_destination",
      reference,
      client,
      path: [...moved.path],
      href: moved.href,
      navigation_context: "This destination is outside Settings.",
      conditions: [...moved.conditions],
      scope: moved.scope,
    };

  const sections = renderer ? rendererSettingsNavigation(client, ["threads", "bots"]) : settingsSections;

  const exact = sections.find((section) => normalizedQuery(section.label) === sectionQuery);

  if (exact) {
    const linked = exact.href === "/settings/computers";

    const requiresMethods =
      Object.hasOwn(settingsSectionMethods, exact.href) &&
      (exact.href !== "/settings/mobile" || client === "web" || client === "desktop");

    const conditions = [
      ...(!settingsSectionEnabled(exact.href, []) ? ["The Threads module must be enabled."] : []),
      ...(exact.href === activityNotchSettingsPath ? ["Canopy Desktop must be running on macOS or Windows."] : []),
      ...(linked ? ["The connected gateway must support linked computers."] : []),
      ...(!linked && requiresMethods ? [`The connected gateway must support ${exact.label}.`] : []),
    ];

    return {
      status: conditions.length ? "conditional_section" : "confirmed_section",
      reference,
      client,
      path: ["Settings", exact.label],
      scope: "The catalogue verifies the section label. Individual controls still need verification.",
      ...sectionContext,
      ...(conditions.length > 0 && { conditions }),
    };
  }

  return {
    status: "unconfirmed",
    reason: "The catalogue does not verify a section or control for this query.",
    search_suggestions: suggestions(sections, sectionQuery),
    ...(renderer && { destination_suggestions: suggestions(destinations, sectionQuery) }),
  };
}
