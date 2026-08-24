/**
 * Wizard IO abstraction (US-01): prompts are collected through this narrow
 * interface so the interactive flow is testable without a TTY — production
 * binds {@link clackIo} (@clack/prompts), tests bind scripted fakes. Prompt
 * answers are converted to plain input data by `selections.ts` BEFORE any
 * domain code runs; no compatibility rule lives in this layer.
 *
 * Prompt values are deliberately concrete (`string` ids or `null` for
 * "none/skip"): every Klyro selection is a provider id, and the concrete
 * typing keeps the @clack/prompts `Option<Value>` conditional happy without
 * casts. Cancellation contract: every prompt may return {@link CANCELLED}
 * (Ctrl-C/Esc); the wizard propagates it and `create` maps it to a clean
 * exit 130 with nothing written.
 */
import * as clack from "@clack/prompts";

/** Sentinel returned when the user cancels a prompt. */
export const CANCELLED = Symbol("klyro.wizard.cancelled");

/** Value of "none / skip" choices alongside provider-id strings. */
export type SelectValue = string | null;

export interface TextPromptOptions {
  readonly message: string;
  readonly placeholder?: string;
  readonly initialValue?: string;
  /** Return an error message to reject, `undefined` to accept. */
  readonly validate?: (value: string | undefined) => string | undefined;
}

export interface SelectOption {
  readonly value: SelectValue;
  readonly label: string;
  readonly hint?: string;
}

export interface SelectPromptOptions {
  readonly message: string;
  readonly options: ReadonlyArray<SelectOption>;
  readonly initialValue?: SelectValue | undefined;
}

/** Multiselect choices always carry concrete string values. */
export interface MultiSelectChoice {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
}

export interface MultiSelectPromptOptions {
  readonly message: string;
  readonly options: ReadonlyArray<MultiSelectChoice>;
  readonly initialValues?: ReadonlyArray<string>;
}

export interface ConfirmPromptOptions {
  readonly message: string;
  readonly initialValue?: boolean | undefined;
}

export interface WizardIo {
  intro(message: string): void;
  outro(message: string): void;
  text(options: TextPromptOptions): Promise<string | typeof CANCELLED>;
  select(options: SelectPromptOptions): Promise<SelectValue | typeof CANCELLED>;
  multiselect(options: MultiSelectPromptOptions): Promise<ReadonlyArray<string> | typeof CANCELLED>;
  confirm(options: ConfirmPromptOptions): Promise<boolean | typeof CANCELLED>;
}

type ClackResult<T> = T | symbol;

function isClackCancel<T>(value: ClackResult<T>): boolean {
  return typeof value === "symbol" && clack.isCancel(value);
}

const wrap = <T>(promise: Promise<ClackResult<T>>): Promise<T | typeof CANCELLED> =>
  promise.then((value) => (isClackCancel(value) ? CANCELLED : (value as T)));

const toClackOptions = (options: ReadonlyArray<SelectOption>): Array<SelectOption> =>
  options.map((option) => ({ ...option }));

const toClackChoices = (options: ReadonlyArray<MultiSelectChoice>): Array<MultiSelectChoice> =>
  options.map((option) => ({ ...option }));

/** Production IO backed by @clack/prompts. */
export const clackIo: WizardIo = {
  intro: (message) => clack.intro(message),
  outro: (message) => clack.outro(message),
  text: (options) => wrap(clack.text({ ...options })),
  select: (options) =>
    wrap(
      clack.select({
        message: options.message,
        options: toClackOptions(options.options),
        ...(options.initialValue === undefined ? {} : { initialValue: options.initialValue }),
      }),
    ),
  multiselect: (options) =>
    wrap(
      clack.multiselect({
        message: options.message,
        options: toClackChoices(options.options),
        initialValues: options.initialValues === undefined ? [] : [...options.initialValues],
      }),
    ),
  confirm: (options) => wrap(clack.confirm({ ...options })),
};
