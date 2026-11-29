/** A portable basename, excluding names that Windows reserves even with extensions. */
export const PROJECT_AGENT_ROLE_SLUG =
  /^(?=.{1,64}$)(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
