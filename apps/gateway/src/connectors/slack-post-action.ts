export const SLACK_POST_ACTION = "canopy.slack.post_message";

export const slackPostName = (row: { namespace: string }) => `${row.namespace.slice(0, 39)}__canopy_post_slack`;

export const SLACK_EDIT_ACTION = "canopy.slack.edit_message";
export const slackEditName = (row: { namespace: string }) => `${row.namespace.slice(0, 39)}__canopy_edit_slack`;
export const slackWrite = (action: string | undefined) => action === SLACK_POST_ACTION || action === SLACK_EDIT_ACTION;
