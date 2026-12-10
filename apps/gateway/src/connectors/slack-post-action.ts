export const SLACK_POST_ACTION = "canopy.slack.post_message";

export const slackPostName = (row: { namespace: string }) => `${row.namespace.slice(0, 39)}__canopy_post_slack`;
