import { execFileSync } from "node:child_process";
import { generateNotes } from "@semantic-release/release-notes-generator";
import { limitReleaseBody } from "./release-body.mjs";

/** Keep the compare link and the commit list on the same pinned range. */
export function releaseNotesRange(gitTag, sha) {
  const log = execFileSync("git", ["log", `refs/tags/${gitTag}..${sha}`, "--format=%H%x00%s"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  const commits = log
    .split("\n")
    .filter(Boolean)
    .map((record) => {
      const [hash, message] = record.split("\0");

      return { hash, message };
    });

  return { lastRelease: { gitTag }, commits };
}

/** Commit bodies can contain entire PR descriptions. Only headers belong in the release summary. */
export async function generateReleaseNotes(options, context) {
  const notes = await generateNotes(
    {
      ...options,
      writerOpts: {
        ...options.writerOpts,
        commitGroupsSort: (a, b) => {
          const order = ["Features", "Bug Fixes", "Performance Improvements"];
          const rank = (title) => (order.includes(title) ? order.indexOf(title) : order.length);

          return rank(a.title) - rank(b.title) || a.title.localeCompare(b.title);
        },
      },
    },
    {
      ...context,
      commits: context.commits.map((commit) => ({ ...commit, message: commit.message.split(/\r?\n/)[0] })),
    },
  );

  const repo = context.options.repositoryUrl.replace(/\.git$/, "");
  const from = context.lastRelease.gitTag || context.lastRelease.gitHead;
  const to = context.nextRelease.gitTag || context.nextRelease.gitHead;

  return limitReleaseBody(notes, `${repo}/compare/${from}...${to}`);
}
