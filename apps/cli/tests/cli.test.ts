/** Runs the real CLI against a stand-in Docker and a stand-in Coolify server. */
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

const cli = join(import.meta.dirname, "../src/main.ts");
const token = "secret-coolify-token";

let home: string;

// Records its arguments, and reports a container as running once `up` was called.
const fakeDocker = `#!/bin/sh
echo "$*" >> "$RIGSTEAD_TEST_HOME/docker.log"
case "$*" in
  *" up "*) [ -e "$RIGSTEAD_TEST_HOME/broken" ] && exit 1; touch "$RIGSTEAD_TEST_HOME/running" ;;
  *" down"*) rm -f "$RIGSTEAD_TEST_HOME/running" ;;
  "volume ls"*) [ -e "$RIGSTEAD_TEST_HOME/a/.env" ] && echo a_data; exit 0 ;;
  *backup*) [ -e "$RIGSTEAD_TEST_HOME/no-backup" ] && exit 1; exit 0 ;;
  *" ps "*) [ -e "$RIGSTEAD_TEST_HOME/running" ] && echo "running healthy"; exit 0 ;;
esac
`;

interface Run {
  readonly code: number | null;
  readonly output: string;
}

function rigstead(args: ReadonlyArray<string>, environment: Record<string, string> = {}) {
  return new Promise<Run>((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: home,
      env: {
        ...process.env,
        COOLIFY_TOKEN: "",
        PATH: `${join(home, "bin")}:${process.env.PATH}`,
        RIGSTEAD_TEST_HOME: home,
        ...environment,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.on("close", (code) => resolve({ code, output }));
  });
}

const read = (path: string) => readFile(join(home, path), "utf8");
const dockerCalls = async () => (await read("docker.log")).trim().split("\n");

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "rigstead-"));
  await mkdir(join(home, "bin"));
  await writeFile(join(home, "bin/docker"), fakeDocker);
  await chmod(join(home, "bin/docker"), 0o755);
});
afterEach(() => rm(home, { recursive: true, force: true }));

describe("create", () => {
  it("makes a folder and never overwrites an existing one", async () => {
    expect((await rigstead(["create", "a", "--agent", "hermes"])).code).toBe(0);
    expect(await read("a/rigstead.yaml")).toContain("agent: hermes");
    const again = await rigstead(["create", "a", "--agent", "opencode"]);
    expect(again.code).toBe(1);
    expect(again.output).toContain("already has files in it");
    expect(await read("a/rigstead.yaml")).toContain("agent: hermes");
  });

  it.each([
    [["create", "a"], "Which agent?"],
    [["create", "a", "--agent", "pi"], "--agent must be one of: hermes, opencode"],
    [["create", "a", "--agent", "hermes", "--prot", "1"], "Unknown option: --prot"],
    [["create", "a", "--agent", "hermes", "--target", "coolify"], "Coolify needs a domain"],
    [["create", "../a", "--agent", "hermes"], "Use lowercase letters"],
  ])("explains what is wrong with %j", async (args, message) => {
    const result = await rigstead(args);
    expect(result.code).toBe(1);
    expect(result.output).toContain(message);
  });
});

describe("running with Docker", () => {
  beforeEach(async () => {
    await rigstead(["create", "a", "--agent", "hermes", "--keys", "OPENAI_API_KEY"]);
  });

  it("generates private passwords once and keeps them", async () => {
    await rigstead(["up", "--dir", "a"]);
    const first = await read("a/.env");
    expect(first).toMatch(/BASIC_AUTH_PASSWORD=[\w-]{43}\n/);
    expect((await stat(join(home, "a/.env"))).mode & 0o777).toBe(0o600);
    await rigstead(["up", "--dir", "a"]);
    expect(await read("a/.env")).toBe(first);
  });

  it("makes a hand-made .env private and uses what is in it", async () => {
    await rigstead(["up", "--dir", "a"]);
    const filled = (await read("a/.env")).replace("OPENAI_API_KEY=", "export OPENAI_API_KEY=mine");
    await writeFile(join(home, "a/.env"), filled);
    await chmod(join(home, "a/.env"), 0o644);
    const { output } = await rigstead(["up", "--dir", "a"]);
    expect(output).not.toContain("Still empty");
    expect(await read("a/.env")).toBe(filled);
    expect((await stat(join(home, "a/.env"))).mode & 0o777).toBe(0o600);
  });

  it("keeps the values of a .env with Windows line endings", async () => {
    await rigstead(["up", "--dir", "a"]);
    const filled = (await read("a/.env")).replace("OPENAI_API_KEY=", "OPENAI_API_KEY=mine");
    const windows = filled.replaceAll("\n", "\r\n");
    await writeFile(join(home, "a/.env"), windows);
    const { output } = await rigstead(["up", "--dir", "a"]);
    expect(output).not.toContain("Still empty");
    expect(await read("a/.env")).toBe(windows);
  });

  it("never prints the password", async () => {
    const { output } = await rigstead(["up", "--dir", "a"]);
    const password = /BASIC_AUTH_PASSWORD=(.+)/.exec(await read("a/.env"))?.[1];
    expect(output).toContain("running at http://localhost:9120");
    expect(output).not.toContain(password);
  });

  it("asks before replacing a hand-edited file", async () => {
    const edited = `${await read("a/compose.yaml")}# mine\n`;
    await writeFile(join(home, "a/compose.yaml"), edited);
    const refused = await rigstead(["up", "--dir", "a"]);
    expect(refused.code).toBe(1);
    expect(refused.output).toContain("-# mine");
    expect(await read("a/compose.yaml")).toBe(edited);
    expect((await rigstead(["up", "--dir", "a", "--yes"])).code).toBe(0);
    expect(await read("a/compose.yaml")).not.toContain("# mine");
  });

  it("won't write through a link that leads out of the folder", async () => {
    await writeFile(join(home, "outside"), "untouched");
    await rm(join(home, "a/compose.yaml"));
    await symlink(join(home, "outside"), join(home, "a/compose.yaml"));
    const result = await rigstead(["up", "--dir", "a", "--yes"]);
    expect(result.output).toContain("is a link to somewhere else");
    expect(await read("outside")).toBe("untouched");
  });

  it("backs up with the agent's own command before updating a running agent", async () => {
    await rigstead(["up", "--dir", "a"]);
    await rigstead(["update", "--dir", "a", "--to", "v9.9.9", "--yes"]);
    const calls = await dockerCalls();
    const backup = calls.findIndex((call) => call.includes("hermes backup"));
    expect(backup).toBeGreaterThan(-1);
    expect(calls.findLastIndex((call) => call.includes(" up "))).toBeGreaterThan(backup);
    expect(await read("a/compose.yaml")).toContain("hermes-agent:v9.9.9");
  });

  it("has nothing to back up before the first start", async () => {
    const result = await rigstead(["update", "--dir", "a", "--to", "v9.9.9", "--yes"]);
    expect(result.code).toBe(0);
    expect((await dockerCalls()).some((call) => call.includes("hermes backup"))).toBe(false);
  });

  it("also backs up a stopped agent, and changes nothing when that fails", async () => {
    await rigstead(["up", "--dir", "a"]);
    await rigstead(["down", "--dir", "a"]);
    await writeFile(join(home, "no-backup"), "");
    const before = await read("a/rigstead.yaml");
    const failed = await rigstead(["update", "--dir", "a", "--to", "v9.9.9", "--yes"]);
    expect(failed.output).toContain("The backup failed, so nothing was changed");
    expect(await read("a/rigstead.yaml")).toBe(before);
    await rm(join(home, "no-backup"));
    expect((await rigstead(["update", "--dir", "a", "--to", "v9.9.9", "--yes"])).code).toBe(0);
    expect((await dockerCalls()).some((call) => /run --rm .*hermes backup/.test(call))).toBe(true);
  });

  it("says how to go back when an update doesn't start", async () => {
    await rigstead(["up", "--dir", "a"]);
    await writeFile(join(home, "broken"), "");
    const result = await rigstead(["update", "--dir", "a", "--to", "v9.9.9", "--yes"]);
    expect(result.code).toBe(1);
    expect(result.output).toContain("rigstead update --to v1.0.6");
  });

  it("removes a key from the settings and from .env", async () => {
    await rigstead(["up", "--dir", "a"]);
    expect(await read("a/.env")).toContain("OPENAI_API_KEY");
    const removed = await rigstead(["remove", "OPENAI_API_KEY", "--dir", "a", "--yes"]);
    expect(removed.code).toBe(0);
    expect(await read("a/.env")).not.toContain("OPENAI_API_KEY");
    expect(await read("a/rigstead.yaml")).not.toContain("OPENAI_API_KEY");
  });
});

it("adds and removes tool packs without losing comments in rigstead.yaml", async () => {
  await rigstead(["create", "b", "--agent", "opencode"]);
  await writeFile(join(home, "b/rigstead.yaml"), `# my notes\n${await read("b/rigstead.yaml")}`);
  await rigstead(["add", "git", "node", "--dir", "b", "--yes"]);
  expect(await read("b/Dockerfile")).toContain("apk add --no-cache git github-cli nodejs npm");
  await rigstead(["remove", "git", "node", "--dir", "b", "--yes"]);
  await expect(read("b/Dockerfile")).rejects.toThrow("ENOENT");
  expect(await read("b/rigstead.yaml")).toContain("# my notes");
});

describe("running on Coolify", () => {
  interface Call {
    readonly route: string;
    readonly authorization: string | undefined;
    readonly body: Record<string, unknown>;
  }
  let server: Server;
  let url: string;
  let calls: Array<Call>;
  let running: boolean;
  let rejection: { status: number; body: unknown } | undefined;

  function answer(route: string): { status: number; body: unknown } {
    if (rejection !== undefined) return rejection;
    const named = (uuid: string) => ({ status: 200, body: [{ id: 1, uuid, name: uuid }] });
    if (route === "GET /servers") return named("server-1");
    if (route === "GET /projects") return named("project-1");
    if (route === "GET /projects/project-1/environments") return named("environment-1");
    if (route === "POST /services") return { status: 201, body: { uuid: "service-1" } };
    if (route === "POST /services/service-1/start" && running) {
      return { status: 400, body: { message: "Service is already running." } };
    }
    if (/^POST .*\/(start|restart\?latest=true)$/.test(route)) running = true;
    if (route.endsWith("/stop")) running = false;
    return { status: 200, body: { status: running ? "running:healthy" : "exited", logs: "hello" } };
  }

  beforeEach(async () => {
    calls = [];
    running = false;
    rejection = undefined;
    server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => (text += String(chunk)));
      request.on("end", () => {
        const route = `${request.method} ${request.url?.replace("/api/v1", "")}`;
        const body = text === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
        calls.push({ route, authorization: request.headers.authorization, body });
        const reply = answer(route);
        response.writeHead(reply.status, { "Content-Type": "application/json" });
        response.end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    url = `http://127.0.0.1:${address.port}`;
    await rigstead([
      "create",
      "c",
      "--agent",
      "hermes",
      "--target",
      "coolify",
      "--domain",
      "hermes.example.com",
      "--keys",
      "OPENAI_API_KEY",
    ]);
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  const deploy = () => rigstead(["up", "--dir", "c"], { COOLIFY_URL: url, COOLIFY_TOKEN: token });

  it("won't touch Coolify while a key is empty", async () => {
    const result = await deploy();
    expect(result.output).toContain("Fill in OPENAI_API_KEY in .env");
    expect(calls).toEqual([]);
  });

  it(
    "fills in the keys before starting, then updates the same service",
    { timeout: 30_000 },
    async () => {
      await writeFile(join(home, "c/.env"), "OPENAI_API_KEY='a$b'\n");
      const first = await deploy();
      expect(first.output).toContain("running at https://hermes.example.com");
      expect(first.output).toContain("webapp register --public-url https://hermes.example.com");
      expect(first.output).not.toContain(token);
      expect(calls.every((call) => call.authorization === `Bearer ${token}`)).toBe(true);
      const routes = calls.map((call) => call.route);
      expect(routes.slice(3, 6)).toEqual([
        "POST /services",
        "PATCH /services/service-1/envs/bulk",
        "POST /services/service-1/start",
      ]);
      const created = calls[3]?.body;
      expect(created).toMatchObject({
        server_uuid: "server-1",
        project_uuid: "project-1",
        environment_uuid: "environment-1",
        instant_deploy: false,
        urls: [{ name: "hermes", url: "https://hermes.example.com:9120" }],
      });
      expect(Buffer.from(String(created?.docker_compose_raw), "base64").toString()).toBe(
        await read("c/compose.yaml"),
      );
      expect(calls[4]?.body).toEqual({
        data: [{ key: "OPENAI_API_KEY", value: "a$b", is_literal: true }],
      });
      expect(await read("c/rigstead.yaml")).toContain("service: service-1");
      expect(await read("c/rigstead.yaml")).not.toContain(token);

      calls = [];
      expect((await deploy()).code).toBe(0);
      expect(calls.map((call) => call.route).slice(0, 4)).toEqual([
        "PATCH /services/service-1",
        "PATCH /services/service-1/envs/bulk",
        "POST /services/service-1/start",
        "POST /services/service-1/restart?latest=true",
      ]);
    },
  );

  it.each([
    [{ status: 401, body: { message: "Unauthenticated." } }, "Check COOLIFY_TOKEN"],
    [{ status: 403, body: {} }, "write and deploy permissions"],
    [{ status: 422, body: { message: "No", errors: { urls: ["taken"] } } }, "taken"],
    [{ status: 200, body: { unexpected: true } }, "wasn't what rigstead expects"],
  ])("explains Coolify's answer %j", async (reply, message) => {
    await writeFile(join(home, "c/.env"), "OPENAI_API_KEY=x\n");
    rejection = reply;
    const result = await deploy();
    expect(result.code).toBe(1);
    expect(result.output).toContain(message);
    expect(result.output).not.toContain(token);
  });

  it("says so when Coolify can't be reached", async () => {
    await writeFile(join(home, "c/.env"), "OPENAI_API_KEY=x\n");
    const result = await rigstead(["up", "--dir", "c"], {
      COOLIFY_URL: "http://127.0.0.1:1",
      COOLIFY_TOKEN: token,
    });
    expect(result.output).toContain("Couldn't reach Coolify at http://127.0.0.1:1");
  });
});
