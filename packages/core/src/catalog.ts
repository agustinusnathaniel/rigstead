/**
 * What rigstead can set up. Everything here describes the outside of an agent:
 * its image, storage, port and sign-in. Providers, models, channels, memory and
 * plugins belong to the agent's own CLI and must not be modelled here.
 */

export const agentIds = ["hermes", "opencode"] as const;
export type AgentId = (typeof agentIds)[number];

export const targets = ["docker", "coolify"] as const;
export type Target = (typeof targets)[number];

/** An environment variable the agent reads by itself. */
export interface KeySuggestion {
  readonly name: string;
  readonly label: string;
}

/** Extra command line tools added to an agent image that ships without them. */
export interface ToolPack {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly apk: ReadonlyArray<string>;
  readonly npm: ReadonlyArray<string>;
}

export interface AgentDefinition {
  readonly id: AgentId;
  readonly name: string;
  readonly summary: string;
  readonly homepage: string;
  readonly image: string;
  /** The newest release this catalog was tested with. */
  readonly release: string;
  readonly command: ReadonlyArray<string>;
  readonly port: number;
  /** Volume name to container path. */
  readonly volumes: Readonly<Record<string, string>>;
  readonly workingDirectory?: string;
  /** The agent's own commands, run inside the container. */
  readonly setupCommand: ReadonlyArray<string>;
  readonly backupCommand?: ReadonlyArray<string>;
  readonly keys: ReadonlyArray<KeySuggestion>;
  readonly tools: ReadonlyArray<ToolPack>;
}

const openrouter = { name: "OPENROUTER_API_KEY", label: "OpenRouter" };
const anthropic = { name: "ANTHROPIC_API_KEY", label: "Anthropic" };
const openai = { name: "OPENAI_API_KEY", label: "OpenAI" };

export const agents: Readonly<Record<AgentId, AgentDefinition>> = {
  hermes: {
    id: "hermes",
    name: "Hermes",
    summary: "Always-on personal agent with a web app, chat channels and memory.",
    homepage: "https://hermes-agent.nousresearch.com",
    image: "nousresearch/hermes-agent",
    release: "v1.0.6",
    command: ["gateway", "run"],
    port: 9120,
    volumes: { data: "/opt/data" },
    setupCommand: ["hermes", "setup"],
    backupCommand: ["hermes", "backup", "--quick", "--label", "before-rigstead-update"],
    keys: [
      { name: "OPENCODE_GO_API_KEY", label: "OpenCode Go" },
      openrouter,
      anthropic,
      openai,
      { name: "TELEGRAM_BOT_TOKEN", label: "Telegram bot token" },
      { name: "TELEGRAM_ALLOWED_USERS", label: "Telegram user IDs allowed to chat" },
    ],
    tools: [],
  },
  opencode: {
    id: "opencode",
    name: "OpenCode",
    summary: "Coding agent that runs as a server you open in the browser.",
    homepage: "https://opencode.ai",
    image: "ghcr.io/anomalyco/opencode",
    release: "2.6.0",
    command: ["serve", "--hostname", "0.0.0.0", "--port", "4096"],
    port: 4096,
    volumes: { home: "/root", workspace: "/workspace" },
    workingDirectory: "/workspace",
    // Without --server, the login starts a second OpenCode server in the container.
    setupCommand: ["opencode", "auth", "login", "--server", "http://127.0.0.1:4096"],
    keys: [
      { name: "OPENCODE_API_KEY", label: "OpenCode Go or Zen" },
      openrouter,
      anthropic,
      openai,
      { name: "GITHUB_TOKEN", label: "GitHub token" },
    ],
    tools: [
      {
        id: "git",
        label: "Git and GitHub",
        description: "git, gh and an SSH client",
        apk: ["git", "github-cli", "openssh-client"],
        npm: [],
      },
      {
        id: "shell",
        label: "Shell utilities",
        description: "bash, curl, jq and ripgrep",
        apk: ["bash", "curl", "jq", "ripgrep"],
        npm: [],
      },
      {
        id: "node",
        label: "Node.js",
        description: "node, npm and pnpm",
        apk: ["nodejs", "npm"],
        npm: ["pnpm"],
      },
      {
        id: "python",
        label: "Python",
        description: "python3, pip and uv",
        apk: ["py3-pip", "python3", "uv"],
        npm: [],
      },
      {
        id: "claude-code",
        label: "Claude Code",
        description: "the claude command",
        apk: ["bash", "nodejs", "npm", "ripgrep"],
        npm: ["@anthropic-ai/claude-code"],
      },
    ],
  },
};
