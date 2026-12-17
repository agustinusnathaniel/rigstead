import { spawn } from "node:child_process";
import { Effect } from "effect";
import { UserError } from "#errors.ts";

interface Command {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
}

interface Exit {
  readonly code: number;
  readonly output: string;
}

function start(command: Command, stdio: "inherit" | "pipe"): Effect.Effect<Exit, UserError> {
  return Effect.tryPromise({
    try: () =>
      new Promise<Exit>((resolve, reject) => {
        const child = spawn(command.program, command.args, { cwd: command.cwd, stdio });
        let output = "";
        child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
        child.stderr?.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code: code ?? 1, output }));
      }),
    catch: (cause) =>
      new UserError({
        message:
          cause instanceof Error && "code" in cause && cause.code === "ENOENT"
            ? `${command.program} isn't installed or isn't on your PATH.`
            : `Couldn't run ${command.program}: ${String(cause)}`,
      }),
  });
}

const describe = (command: Command): string => [command.program, ...command.args].join(" ");

/** Runs a command and returns what it printed. */
export const capture = (command: Command): Effect.Effect<string, UserError> =>
  start(command, "pipe").pipe(
    Effect.flatMap(({ code, output }) =>
      code === 0
        ? Effect.succeed(output)
        : Effect.fail(
            new UserError({ message: `"${describe(command)}" failed:\n${output.trim()}` }),
          ),
    ),
  );

/** Hands the terminal to a command, so its own prompts and progress work. */
export const handOver = (command: Command): Effect.Effect<void, UserError> =>
  start(command, "inherit").pipe(
    Effect.flatMap(({ code }) =>
      code === 0
        ? Effect.void
        : Effect.fail(
            new UserError({ message: `"${describe(command)}" stopped with code ${code}.` }),
          ),
    ),
  );
