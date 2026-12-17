import { stringify } from "yaml";
import { agents } from "#catalog.ts";
import { publicUrl, type Setup } from "#setup.ts";

const hermesManagedDirectory = "/etc/hermes";

/**
 * Hermes reads /etc/hermes as settings pinned by whoever deploys it, separate
 * from the user's own config on the data volume. Coolify never updates an inline
 * file it already created, so the address is left to `hermes webapp register` there.
 */
export function hermesManagedConfig(setup: Setup): string {
  return stringify({
    webapp: {
      enabled: true,
      host: "0.0.0.0",
      port: agents.hermes.port,
      ...(setup.target === "docker" && { public_url: publicUrl(setup) }),
    },
  });
}

/**
 * Hermes keeps its Webapp closed until a sign-in exists. On Coolify that happens
 * after deployment, so health follows the gateway instead of the Webapp.
 */
function healthCheck(setup: Setup): string {
  if (setup.agent === "hermes") {
    return setup.target === "coolify"
      ? "curl -fsS http://127.0.0.1:8642/health >/dev/null"
      : `curl -fsS http://127.0.0.1:${agents.hermes.port}/api/health >/dev/null`;
  }
  return (
    `wget -qO /dev/null --header "Authorization: Basic ` +
    `$$(printf 'opencode:%s' "$$OPENCODE_PASSWORD" | base64 | tr -d '\\n')" ` +
    `http://127.0.0.1:${agents.opencode.port}/api/info`
  );
}

function imageOrBuild(setup: Setup, dockerfile: string | undefined) {
  if (dockerfile === undefined) return { image: `${agents[setup.agent].image}:${setup.release}` };
  return setup.target === "coolify"
    ? { build: { context: ".", dockerfile_inline: dockerfile } }
    : { build: "." };
}

function agentEnvironment(setup: Setup): Record<string, string> {
  if (setup.target === "docker") return {};
  const service = setup.agent.toUpperCase();
  const keys = Object.fromEntries((setup.keys ?? []).map((key) => [key, `\${${key}:?}`]));
  return {
    // Coolify reads this value as a path; the domain itself is set through the API urls field.
    [`SERVICE_URL_${service}_${agents[setup.agent].port}`]: "/",
    ...(setup.agent === "opencode" && { OPENCODE_PASSWORD: "${SERVICE_PASSWORD_64_OPENCODE}" }),
    ...keys,
  };
}

function mounts(setup: Setup): Array<unknown> {
  const volumes = Object.entries(agents[setup.agent].volumes).map(
    ([name, path]) => `${name}:${path}`,
  );
  if (setup.agent !== "hermes") return volumes;
  if (setup.target === "docker") return [...volumes, `./hermes:${hermesManagedDirectory}:ro`];
  return [
    ...volumes,
    {
      type: "bind",
      source: "./hermes/config.yaml",
      target: `${hermesManagedDirectory}/config.yaml`,
      read_only: true,
      is_directory: false,
      content: hermesManagedConfig(setup),
    },
  ];
}

export function renderCompose(setup: Setup, dockerfile: string | undefined): string {
  const agent = agents[setup.agent];
  const local = setup.target === "docker";
  const environment = agentEnvironment(setup);
  const service = {
    ...imageOrBuild(setup, dockerfile),
    command: [...agent.command],
    restart: "unless-stopped",
    ...(agent.workingDirectory !== undefined && { working_dir: agent.workingDirectory }),
    ...(setup.agent === "hermes" && { shm_size: "1gb" }),
    ...(local && {
      env_file: ".env",
      ports: [`127.0.0.1:${setup.port ?? agent.port}:${agent.port}`],
    }),
    ...(Object.keys(environment).length > 0 && { environment }),
    volumes: mounts(setup),
    healthcheck: {
      test: ["CMD-SHELL", healthCheck(setup)],
      interval: "15s",
      timeout: "5s",
      retries: 8,
      start_period: "90s",
    },
  };
  const document = {
    ...(local && { name: setup.name }),
    services: { [setup.agent]: service },
    volumes: Object.fromEntries(Object.keys(agent.volumes).map((name) => [name, {}])),
  };
  return stringify(document, { lineWidth: 0 });
}
