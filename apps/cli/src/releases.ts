import { agents, type AgentId } from "@rigstead/core/catalog";
import { Effect, Schema } from "effect";
import { UserError } from "#errors.ts";

const DockerHubTags = Schema.Struct({
  next: Schema.NullOr(Schema.String),
  results: Schema.Array(Schema.Struct({ name: Schema.String })),
});
const NpmTags = Schema.Struct({ latest: Schema.String });

const hermesRelease = /^v\d+\.\d+\.\d+$/;
const maximumPages = 10;

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json();
}

/** Tags come newest first, and daily builds outnumber releases, so this reads pages until it finds one. */
async function latestHermes(): Promise<string> {
  let url: string | null =
    "https://hub.docker.com/v2/repositories/nousresearch/hermes-agent/tags?page_size=100&ordering=last_updated";
  for (let page = 0; page < maximumPages && url !== null; page += 1) {
    const tags: typeof DockerHubTags.Type = Schema.decodeUnknownSync(DockerHubTags)(
      await getJson(url),
    );
    const release = tags.results.find((tag) => hermesRelease.test(tag.name));
    if (release !== undefined) return release.name;
    url = tags.next;
  }
  throw new Error("no release found on Docker Hub");
}

async function latestOpenCode(): Promise<string> {
  const tags = await getJson("https://registry.npmjs.org/-/package/@opencode%2fcli/dist-tags");
  return Schema.decodeUnknownSync(NpmTags)(tags).latest;
}

const lookups: Readonly<Record<AgentId, () => Promise<string>>> = {
  hermes: latestHermes,
  opencode: latestOpenCode,
};

// fetch hides the reason for a failed connection in its cause.
function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { cause } = error;
  if (cause instanceof Error && "code" in cause) return String(cause.code);
  return error.message;
}

export const latestRelease = (agent: AgentId): Effect.Effect<string, UserError> =>
  Effect.tryPromise({
    try: lookups[agent],
    catch: (error) =>
      new UserError({
        message: `Couldn't look up the latest ${agents[agent].name} release (${reason(error)}). Try again, or choose one with --to.`,
      }),
  }).pipe(Effect.retry({ times: 2 }));
