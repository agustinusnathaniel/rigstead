import { Data } from "effect";

/** Something the user can act on. The message says what went wrong and what to do. */
export class UserError extends Data.TaggedError("UserError")<{ readonly message: string }> {}

export class Cancelled extends Data.TaggedError("Cancelled")<{}> {}
