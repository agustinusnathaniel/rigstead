import * as clack from "@clack/prompts";
import { Context, Effect, Layer } from "effect";
import { Cancelled, UserError } from "#errors.ts";

export interface Choice<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly hint?: string;
}

interface TextQuestion {
  readonly message: string;
  readonly placeholder?: string;
  readonly initialValue?: string;
  readonly validate?: (value: string) => string | undefined;
}

interface TerminalService {
  /** False in scripts and CI, where nothing may wait for an answer. */
  readonly interactive: boolean;
  readonly say: (message: string) => Effect.Effect<void>;
  readonly warn: (message: string) => Effect.Effect<void>;
  readonly confirm: (message: string) => Effect.Effect<boolean, Cancelled | UserError>;
  readonly text: (question: TextQuestion) => Effect.Effect<string, Cancelled | UserError>;
  readonly secret: (message: string) => Effect.Effect<string, Cancelled | UserError>;
  readonly select: <Value extends string>(
    message: string,
    choices: ReadonlyArray<Choice<Value>>,
  ) => Effect.Effect<Value, Cancelled | UserError>;
  readonly selectMany: <Value extends string>(
    message: string,
    choices: ReadonlyArray<Choice<Value>>,
  ) => Effect.Effect<Array<Value>, Cancelled | UserError>;
}

export class Terminal extends Context.Service<Terminal, TerminalService>()("rigstead/Terminal") {}

const interactive = process.stdin.isTTY === true && process.stdout.isTTY === true;

function ask<Value>(
  message: string,
  prompt: () => Promise<Value | symbol>,
): Effect.Effect<Value, Cancelled | UserError> {
  if (!interactive) {
    return Effect.fail(
      new UserError({
        message: `This needs an answer: "${message}". Pass it as an option instead.`,
      }),
    );
  }
  return Effect.promise(prompt).pipe(
    Effect.flatMap((answer) =>
      clack.isCancel(answer) ? Effect.fail(new Cancelled()) : Effect.succeed(answer as Value),
    ),
  );
}

const option = <Value extends string>(choice: Choice<Value>) =>
  ({ value: choice.value, label: choice.label, hint: choice.hint }) as clack.Option<Value>;

export const TerminalLayer = Layer.succeed(Terminal, {
  interactive,
  say: (message) => Effect.sync(() => clack.log.message(message)),
  warn: (message) => Effect.sync(() => clack.log.warn(message)),
  confirm: (message) => ask(message, () => clack.confirm({ message })),
  text: ({ message, placeholder, initialValue, validate }) =>
    ask(message, () =>
      clack.text({
        message,
        placeholder,
        initialValue,
        validate: validate && ((value) => validate(value ?? "")),
      }),
    ).pipe(Effect.map((value) => value ?? "")),
  secret: (message) =>
    ask(message, () => clack.password({ message })).pipe(Effect.map((value) => value ?? "")),
  select: (message, choices) =>
    ask(message, () => clack.select({ message, options: choices.map(option) })),
  selectMany: (message, choices) =>
    ask(message, () =>
      clack.multiselect({ message, options: choices.map(option), required: false }),
    ),
});
