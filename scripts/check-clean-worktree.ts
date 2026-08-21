/**
 * Release-precondition guard: refuses to cut packages when the working tree
 * is dirty, so published artifacts always correspond to a reviewed commit.
 *
 * Deliberately NOT cached and NOT part of the build path: worktree state is
 * not a build input, it is a release-act precondition. The publishing
 * procedure runs this before packing anything.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

try {
  const { stdout } = await execFileAsync("git", ["status", "--porcelain"]);
  if (stdout.trim().length > 0) {
    console.error(
      "check-clean-worktree: working tree is dirty; commit or stash before cutting a release.\n" +
        stdout,
    );
    process.exitCode = 1;
  } else {
    console.log("check-clean-worktree: working tree clean.");
  }
} catch (error) {
  console.error(
    `check-clean-worktree: git status failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
