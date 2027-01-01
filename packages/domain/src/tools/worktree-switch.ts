import { str, type JsonObject } from "../json.ts";

/** Show the requested destination until the gateway returns the worktree bound to this thread. */
export function worktreeSwitchFacts(args: JsonObject, result: JsonObject): string[] {
  const cwd = str(result["cwd"]);
  const branch = str(result["branch"]);
  const detached = str(result["detached_commit"]);
  const destination = str(result["destination_cwd"]);

  const head = detached ? `Detached at ${detached}` : branch && `Branch ${branch}`;

  if (destination) return [str(result["project"]), head, destination];

  if (cwd) return [head, cwd, "The next turn starts here"];
  const requested = str(args["branch"]);

  return [requested ? `New branch ${requested}` : str(args["path"])];
}
