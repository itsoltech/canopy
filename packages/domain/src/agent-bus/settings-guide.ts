import { Schema } from "effect";

export const SETTINGS_GUIDE_TOOL = "find_canopy_settings";
export const SETTINGS_CLIENTS = ["web", "desktop", "ios", "android"] as const;

export const NETWORK_ACCESS_PURPOSE =
  "Canopy's Network access section manages incoming connections to Canopy, such as those from phones, other computers or workers, depending on the gateway. It has no effect on outbound internet access from an agent process, including access to GitHub.";

export const SETTINGS_REPLY_GUIDANCE = [
  "For questions about where to change a Canopy setting, use find_canopy_settings when available. Use only the client and exact app version reported by the user or supplied as verified context for this message. Windows alone does not distinguish desktop from web. A gateway version, worker version or selected update channel does not identify the user's app.",
  "For a moved_destination result, give its path outside Settings and use its href if linking. Use its scope to check whether the destination fits the question and include its visibility requirements.",
  "Verify the section's purpose before recommending it. Section evidence verifies a label, not whether it controls the behavior the user asks about. Describe conditional sections with their visibility requirements.",
  "If the client, version, section, or control cannot be verified, explicitly say which detail is unknown and leave the path unconfirmed. Ask only for details needed to answer the question. Suggest Settings search only when relevant. Never guess a tab, control, or link.",
  "Use destination_suggestions as leads for follow-up lookups by name.",
  NETWORK_ACCESS_PURPOSE,
].join(" ");

const version = Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(80));

export const settingsGuide = {
  name: SETTINGS_GUIDE_TOOL,
  description:
    "Look up Canopy Settings sections and destinations moved outside Settings. Pass only the verified client and exact published app version. A gateway or worker version or selected update channel does not identify the app. A moved_destination gives the web or desktop path and href outside Settings, its scope and visibility requirements. A confirmed section verifies its label only. Use the section purpose when provided. A conditional section requires the listed conditions. Keyword matches appear in search_suggestions for Settings sections and destination_suggestions for destinations outside Settings. Suggestions cannot verify individual controls.",
  args: Schema.Struct({
    query: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(160)),
    client: Schema.optionalKey(Schema.Literals(SETTINGS_CLIENTS)),
    client_version: Schema.optionalKey(version),
  }),
  mutates: false,
};

export type SettingsGuideArgs = Schema.Schema.Type<typeof settingsGuide.args>;
