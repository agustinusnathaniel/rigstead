/** The command that recreates a setup, shown by the website. */
import { agents } from "#catalog.ts";
import type { Setup } from "#setup.ts";

export function createCommandFor(setup: Setup): string {
  const flags = [`--agent ${setup.agent}`, `--target ${setup.target}`];
  if (setup.release !== agents[setup.agent].release) flags.push(`--release ${setup.release}`);
  if (setup.port !== undefined) flags.push(`--port ${setup.port}`);
  if (setup.domain !== undefined) flags.push(`--domain ${setup.domain}`);
  if (setup.tools !== undefined && setup.tools.length > 0) {
    flags.push(`--tools ${setup.tools.join(",")}`);
  }
  if (setup.keys !== undefined && setup.keys.length > 0)
    flags.push(`--keys ${setup.keys.join(",")}`);
  return `npx rigstead@latest create ${setup.name} ${flags.join(" ")}`;
}
