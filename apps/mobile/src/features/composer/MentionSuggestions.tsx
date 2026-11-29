import type { ui } from "@canopy/contracts";
import { ReferenceSuggestions } from "./ReferenceSuggestions";
import { MentionOptions } from "./MentionOptions";
import { useMentionSuggestions, type MentionOption } from "./useMentionSuggestions";
import type { ActiveTrigger } from "./mention-trigger";
import type { RoleScope } from "../agent-roles/roles";

const emptyText = {
  "/": "No commands match.",
  $: "No skills or plugins match.",
  "@": "No files match.",
} as const;

/**
 * The mention list over the composer while the caret is in a trigger ("/", "$", "@", "#"): compact rows grouped
 * as on the web; tapping one puts its badge in place of the typed query.
 */
export function MentionSuggestions({
  scope,
  trigger,
  roles,
  onPick,
}: {
  scope: ui.MentionScope | undefined;
  trigger: ActiveTrigger | undefined;
  /** Where "@" reads agent roles from: only a main thread delegates to them, so others pass none. */
  roles?: RoleScope | undefined;
  onPick: (option: MentionOption) => void;
}) {
  const { options, loading, error } = useMentionSuggestions(scope, trigger?.char === "#" ? undefined : trigger, roles);

  if (!trigger) return null;

  if (trigger.char === "#") return <ReferenceSuggestions scope={scope} trigger={trigger} onPick={onPick} />;

  return (
    <MentionOptions
      queryKey={`${trigger.char}:${trigger.query}`}
      label={trigger.char === "@" ? (roles ? "Agent roles and files" : "Files") : "Suggestions"}
      options={options}
      loading={loading}
      error={error}
      empty={trigger.char === "@" && roles ? "No agent roles or files match." : emptyText[trigger.char]}
      onPick={onPick}
    />
  );
}
