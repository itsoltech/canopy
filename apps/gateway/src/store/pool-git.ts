import { decryptSecret, encryptSecret } from "@canopy/db/secrets";
import { createHmac } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

interface Identity {
  revision: string;
  public_key: string;
  url: string;
  branch: string;
  fingerprint: string;
}

export function poolGitStore(sql: SqlClient.SqlClient, root: Buffer) {
  function derive(owner: string, project: string, row: Identity, purpose: string) {
    return createHmac("sha256", root)
      .update(
        JSON.stringify([
          "canopy/pool-git/v1",
          purpose,
          owner.toLowerCase(),
          project.toLowerCase(),
          row.revision,
          row.public_key,
          row.url,
          row.branch,
          row.fingerprint,
        ]),
      )
      .digest();
  }

  return {
    poolGitIdentity(owner: string, project: string) {
      return Effect.gen(function* () {
        const [row] = yield* sql<Identity & { private_key: Uint8Array }>`
          SELECT revision,public_key,private_key,url,branch,fingerprint FROM worker_pool_git
          WHERE owner_user_id=${owner} AND project_id=${project}`;

        if (!row) return;

        return {
          publicKey: row.public_key,
          revision: row.revision,
          remote: { url: row.url, branch: row.branch, fingerprint: row.fingerprint },
          open: () => decryptSecret(derive(owner, project, row, "key"), row.private_key),
          // Keep manual previews valid and separate, even when automation uses the saved branch.
          checkout: (head: string, branch = "") =>
            createHmac("sha256", derive(owner, project, row, branch ? "automated-checkout" : "checkout"))
              .update(branch ? JSON.stringify([branch, head]) : head)
              .digest("hex"),
        };
      });
    },
    savePoolGitIdentity(owner: string, project: string, row: Identity, privateKey: string) {
      const sealed = encryptSecret(derive(owner, project, row, "key"), privateKey);

      return sql`INSERT INTO worker_pool_git(owner_user_id,project_id,revision,public_key,private_key,url,branch,fingerprint)
        VALUES (${owner},${project},${row.revision},${row.public_key},${sealed},${row.url},${row.branch},${row.fingerprint})
        ON CONFLICT(owner_user_id,project_id) DO UPDATE SET revision=excluded.revision, public_key=excluded.public_key,
          private_key=excluded.private_key, url=excluded.url, branch=excluded.branch, fingerprint=excluded.fingerprint`;
    },
    deletePoolGitIdentity(owner: string, project: string) {
      return sql`DELETE FROM worker_pool_git WHERE owner_user_id=${owner} AND project_id=${project}`;
    },
  };
}
