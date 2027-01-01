import { Schema } from "effect";

const argumentsSchema = Schema.Struct({
  workspace_id: Schema.optionalKey(
    Schema.String.check(Schema.isUUID()).annotate({
      description:
        "For a misplaced task only, the other project's workspace ID on this worker from list_agents. Requires continuation.",
    }),
  ),
  branch: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(255)).annotate({
      description:
        "Exact name of the new Git branch to create from the current HEAD or the destination project's checkout HEAD.",
    }),
  ),
  path: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/), Schema.isMaxLength(32_767)).annotate({
      description:
        "Absolute path to an existing worktree root in the selected workspace repository, or to the configured workspace directory.",
    }),
  ),
  continuation: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(100_000)).annotate({
      description: "Work to do next. Queues a turn in the destination worktree after this turn finishes.",
    }),
  ),
}).pipe(
  Schema.refine(
    (args): args is typeof args & ({ branch: string; path?: never } | { branch?: never; path: string }) =>
      (args.branch !== undefined) !== (args.path !== undefined),
    { message: "Provide exactly one of branch or path." },
  ),
  Schema.check(
    Schema.makeFilter(
      (args) => !args.workspace_id || !!args.continuation || "Provide continuation to switch projects.",
    ),
  ),
);

export const switchWorktree = {
  name: "switch_worktree",
  description:
    "Switch this thread's working directory as the final action of the current turn. Provide exactly one of branch or path. " +
    "If the owner's task clearly belongs to another configured project, use list_agents and pass its workspace_id on this worker, a new branch or its verified path, and continuation. The project changes only after this turn completes successfully. " +
    "Use branch to create a worktree on a new branch from the selected checkout's commit. Uncommitted changes stay in the source worktree. " +
    "Use path for a worktree listed by Git in the selected workspace repository, including one you created or the primary checkout. " +
    "Returns the destination cwd and branch. The next turn starts there. Include continuation to queue remaining work.",
  args: argumentsSchema,
  mutates: true,
} as const;
