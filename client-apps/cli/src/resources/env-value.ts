// Reading a secret from an environment variable the caller names, so the
// secret never rides the command line, where shell history and the process
// list would keep it. Every command that takes a secret this way reads it here,
// so an unset or empty variable is refused in one wording everywhere.

import { UsageError } from "../errors/index.js";

/**
 * The value of environment variable `variable` in `env`, whole. An unset or
 * empty variable is refused by name, never echoing a value.
 */
export function readEnvValue(variable: string, env: NodeJS.ProcessEnv): string {
  const value = env[variable] ?? "";
  if (value === "") {
    throw new UsageError(`environment variable ${variable} is not set or empty`);
  }
  return value;
}
