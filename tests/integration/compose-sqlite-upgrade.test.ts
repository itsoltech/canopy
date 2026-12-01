import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { SQL } from "bun";
import { migrate } from "@canopy/db";
import { tempDirs } from "@canopy/testing";
import { PgClient } from "@effect/sql-pg";
import { Effect, Redacted } from "effect";
import { randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Run with a local SQLite-capable gateway image (build instructions in docs/deploy.md).
const image = process.env["CANOPY_SQLITE_COMPOSE_TEST_IMAGE"];
const previousImage = process.env["CANOPY_POSTGRES_COMPOSE_TEST_IMAGE"];
const temp = tempDirs();
const target = "/home/canopy/.local/share/canopy/database/gateway.sqlite";

function installation(legacy: boolean) {
  const dir = temp("canopy-compose-sqlite-");
  const project = "canopy_sqlite_test_" + crypto.randomUUID().replaceAll("-", "");
  const password = randomBytes(24).toString("hex");

  for (const name of ["docker-compose.yml", "canopy-server"]) {
    copyFileSync(new URL("../../deploy/" + name, import.meta.url), join(dir, name));
  }

  writeFileSync(
    join(dir, ".env"),
    [
      "COMPOSE_PROJECT_NAME=" + project,
      "CANOPY_UI_SERVICE_TOKEN=" + randomBytes(32).toString("hex"),
      "CANOPY_SECRETS_KEY=" + randomBytes(32).toString("base64"),
      ...(legacy ? ["POSTGRES_PASSWORD=" + password] : []),
      "CANOPY_WEB=off",
    ].join("\n"),
    { mode: 0o600 },
  );
  writeFileSync(
    join(dir, "docker-compose.override.yml"),
    `services:
  postgres:
    ports: ["127.0.0.1::5432"]
  gateway:
    image: ${JSON.stringify(image)}
    pull_policy: never
    ports: !reset []
    stop_grace_period: 2s
    healthcheck:
      interval: 1s
      retries: 20
  migrate:
    image: ${JSON.stringify(image)}
    pull_policy: never
`,
  );

  const run = async (args: string[], expected = 0, environment: NodeJS.ProcessEnv = {}) => {
    const child = Bun.spawn(args, {
      cwd: dir,
      env: { ...process.env, ...environment, COMPOSE_PROJECT_NAME: project, COMPOSE_PROFILES: "" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);

    if (exit !== expected) throw new Error("Deployment command failed: " + stderr.replaceAll(password, "[redacted]"));

    return stdout.trim();
  };

  const compose = ["docker", "compose", "-f", "docker-compose.yml", "-f", "docker-compose.override.yml"];
  const sqlite = [...compose, "-f", `.canopy-sqlite-${project}/docker-compose.yml`];

  const cleanup = () =>
    run([
      ...(existsSync(join(dir, `.canopy-sqlite-${project}/docker-compose.yml`)) ? sqlite : compose),
      "--profile",
      "postgres-import",
      "down",
      "--volumes",
      "--remove-orphans",
    ]);

  return { dir, project, password, run, compose, sqlite, cleanup };
}

async function legacyDatabase(deployment: ReturnType<typeof installation>) {
  const { run, compose, password } = deployment;
  const owner = crypto.randomUUID();
  await run([...compose, "up", "-d", "--wait", "postgres"]);
  const port = Number((await run([...compose, "port", "postgres", "5432"])).split(":").at(-1));
  await Effect.runPromise(
    migrate.pipe(
      Effect.provide(
        PgClient.layer({
          host: "127.0.0.1",
          port,
          username: "canopy",
          database: "canopy",
          password: Redacted.make(password),
        }),
      ),
    ),
  );
  {
    await using db = new SQL({ hostname: "127.0.0.1", port, username: "canopy", database: "canopy", password });
    await db`INSERT INTO users(id,email,display_name,role) VALUES(${owner},'before@example.test','Previous owner','admin')`;
  }

  return owner;
}

test.skipIf(!image)(
  "Compose imports its existing PostgreSQL volume and reopens SQLite with the source stopped",
  async () => {
    const deployment = installation(true);
    const { dir, project, password, run, sqlite } = deployment;

    try {
      // Missing source storage with existing installation credentials is recoverable.
      await run(["python3", "canopy-server", "update"], 1);
      expect(await run([...sqlite, "ps", "-q", "gateway"])).toBe("");
      const owner = await legacyDatabase(deployment);
      await run([
        ...deployment.compose,
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "canopy",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "CREATE DATABASE canopy_stale TEMPLATE canopy",
      ]);
      const overrides = join(dir, "docker-compose.override.yml");
      const next = readFileSync(overrides, "utf8");

      const previous =
        previousImage && image ? next.replaceAll(JSON.stringify(image), JSON.stringify(previousImage)) : undefined;

      if (previous) {
        writeFileSync(overrides, previous);
        await run(["python3", "canopy-server", "up"]);
        expect(await run([...deployment.compose, "ps", "-q", "gateway"])).not.toBe("");
        writeFileSync(overrides, next);
      }

      // An unchanged distributed Compose manifest still opens the original PostgreSQL
      // database when pulling a newer image under its read-only legacy credential mount.
      await run([...deployment.compose, "up", "-d", "--wait", "gateway"]);
      const originalGateway = await run([...deployment.compose, "ps", "-q", "gateway"]);
      const ownerUrl = "postgres://canopy:" + password + "@postgres:5432/canopy";

      if (image) {
        // Preceding releases had only the owner URL and no database mount at all.
        await run(
          [
            "docker",
            "run",
            "--rm",
            "--read-only",
            "--tmpfs",
            "/tmp",
            "--network",
            project + "_control",
            "-e",
            "CANOPY_DATABASE_URL",
            image,
            "migrate",
          ],
          0,
          { CANOPY_DATABASE_URL: ownerUrl },
        );
      }

      // Older configurations can retain only the original owner DSN after cluster initialization.
      const envFile = join(dir, ".env");
      writeFileSync(
        envFile,
        readFileSync(envFile, "utf8").replace(
          "POSTGRES_PASSWORD=" + password,
          "CANOPY_DATABASE_URL=postgres://canopy:" + password + "@postgres:5432/canopy",
        ),
      );
      const correct = readFileSync(envFile, "utf8");
      writeFileSync(envFile, correct.replace(ownerUrl, ownerUrl + "_stale"));
      await run(["python3", "canopy-server", "update"], 1);
      expect(await run([...deployment.compose, "ps", "-q", "gateway"])).toBe(originalGateway);
      writeFileSync(envFile, correct);
      await run(["python3", "canopy-server", "update"]);
      expect(await run([...sqlite, "--profile", "postgres-import", "ps", "-q", "postgres"])).toBe("");
      await run([...sqlite, "stop", "gateway"]);
      await run([...sqlite, "cp", "gateway:" + target, "./copied.sqlite"]);
      {
        using copy = new Database(join(dir, "copied.sqlite"), { readonly: true });
        expect(copy.query("SELECT email FROM users WHERE id=?").values(owner)).toEqual([["before@example.test"]]);
      }

      const inspect = await run([
        "docker",
        "inspect",
        "--format",
        "{{range .Config.Env}}{{println .}}{{end}}",
        await run([...sqlite, "ps", "--all", "-q", "gateway"]),
      ]);

      expect(inspect.includes("CANOPY_DATABASE_URL=")).toBe(false);
      expect(inspect.includes(password)).toBe(false);

      if (previous) {
        writeFileSync(overrides, previous);
        await run(["python3", "canopy-server", "update"], 1);
        expect(await run([...sqlite, "--profile", "postgres-import", "ps", "-q", "postgres"])).toBe("");
        writeFileSync(overrides, next);
      }

      // Remove this fixture's source, then restart. A lost target must not fall through to fresh setup.
      await run([...sqlite, "--profile", "postgres-import", "rm", "-f", "postgres"]);
      await run(["docker", "volume", "rm", project + "_postgres"]);
      await run(["python3", "canopy-server", "update"]);
      await run([...sqlite, "stop", "gateway"]);
      await run([...sqlite, "run", "--rm", "--no-deps", "-T", "--entrypoint", "rm", "migrate", target]);
      await run(["python3", "canopy-server", "update"], 1);
      expect(await run([...sqlite, "ps", "-q", "gateway"])).toBe("");
    } finally {
      await deployment.cleanup();
    }
  },
  180_000,
);

test.skipIf(!image)(
  "fresh Compose needs no PostgreSQL password, service or source volume",
  async () => {
    const { project, run, sqlite, cleanup } = installation(false);

    try {
      await run(["python3", "canopy-server", "install"]);
      expect(await run(["docker", "volume", "ls", "-q", "--filter", "name=" + project + "_postgres"])).toBe("");
      expect(await run([...sqlite, "--profile", "postgres-import", "ps", "--all", "-q", "postgres"])).toBe("");
      expect((await run(["docker", "compose", "config", "--services"])).split("\n")).not.toContain("postgres");
      await run([...sqlite, "run", "--rm", "--no-deps", "-T", "migrate"]);
      await run([...sqlite, "stop", "gateway"]);
      const maintenance = [...sqlite, "run", "--rm", "--no-deps", "-T"];
      // Both replacement files agree with one another, but belong to another installation.
      await run([...maintenance, "-e", "CANOPY_SQLITE_PATH=" + target + ".other", "migrate", "migrate"]);

      for (const suffix of ["", ".authority"]) {
        await run([...maintenance, "--entrypoint", "mv", "migrate", target + ".other" + suffix, target + suffix]);
      }

      // Reboot restarts the container directly, bypassing both the installer and Compose dependencies.
      const container = await run([...sqlite, "ps", "--all", "-q", "gateway"]);
      await run(["docker", "update", "--restart=no", container]);
      await run(["docker", "start", container]);
      const deadline = Date.now() + 10_000;
      let state = "";

      do {
        state = await run(["docker", "inspect", "--format", "{{.State.Status}}/{{.State.ExitCode}}", container]);

        if (state.startsWith("exited/")) break;
        await Bun.sleep(100);
      } while (Date.now() < deadline);

      expect(state).toBe("exited/1");
      await run(["python3", "canopy-server"], 1);
      expect(await run([...sqlite, "ps", "-q", "gateway"])).toBe("");
    } finally {
      await cleanup();
    }
  },
  90_000,
);

test.skipIf(!image)(
  "Compose imports an external source DSN while its administrator retains the PostgreSQL service",
  async () => {
    const previous = installation(true);
    const next = installation(false);

    try {
      await legacyDatabase(previous);
      // The operator's source is already accessible to the gateway on the control network.
      appendFileSync(
        join(next.dir, "docker-compose.override.yml"),
        `networks:
  control:
    external: true
    name: ${previous.project}_control
`,
      );
      const id = await previous.run([...previous.compose, "ps", "-q", "postgres"]);
      const hostname = await previous.run(["docker", "inspect", "--format", "{{.Name}}", id]);
      appendFileSync(
        join(next.dir, ".env"),
        "\nCANOPY_DATABASE_URL=postgres://canopy@" + hostname.slice(1) + ":5432/canopy\n",
      );
      const override = join(next.dir, "docker-compose.override.yml");
      const databaseCredential = target.replace("gateway.sqlite", "external-password");

      const configured = readFileSync(override, "utf8").replace(
        /^  (gateway|migrate):$/gm,
        "  $1:\n    environment:\n      CANOPY_DATABASE_URL: ${CANOPY_DATABASE_URL}\n      CANOPY_DATABASE_PASSWORD_FILE: " +
          databaseCredential,
      );

      writeFileSync(override, configured);
      await next.run(
        [
          ...next.compose,
          "run",
          "--rm",
          "--no-deps",
          "-T",
          "--entrypoint",
          "sh",
          "-e",
          "TEST_SOURCE_PASSWORD",
          "migrate",
          "-ec",
          'umask 077; printf %s "$TEST_SOURCE_PASSWORD" > "$1"',
          "--",
          databaseCredential,
        ],
        0,
        { TEST_SOURCE_PASSWORD: previous.password },
      );
      await next.run([...next.compose, "up", "-d", "--no-deps", "--wait", "gateway"]);
      await next.run(["python3", "canopy-server"]);
      expect(await previous.run([...previous.compose, "ps", "-q", "postgres"])).toBe(id);
      expect(
        await previous.run([
          ...previous.compose,
          "exec",
          "-T",
          "postgres",
          "psql",
          "-U",
          "canopy",
          "-tAc",
          "SELECT state FROM gateway_relocation_fence",
        ]),
      ).toBe("committed");
      expect(await next.run([...next.sqlite, "--profile", "postgres-import", "ps", "--all", "-q", "postgres"])).toBe(
        "",
      );
    } finally {
      try {
        await next.cleanup();
      } finally {
        await previous.cleanup();
      }
    }
  },
  120_000,
);
