import { homedir } from 'node:os';
import { join } from 'node:path';

/** Resolve the process home lazily so command tests and embedded callers can isolate state. */
export function cliHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.HOME?.trim();
  return configured === undefined || configured.length === 0 ? homedir() : configured;
}

/** Resolve the CLI's state root, including the isolated-test override. */
export function cliStateDir(
  home: string = cliHomeDir(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.MITON_STATE_DIR?.trim();
  return override === undefined || override.length === 0 ? join(home, '.miton') : override;
}

/** Resolve CLI-owned configuration without inheriting the state override. */
export function cliConfigDir(
  home: string = cliHomeDir(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.MITON_CONFIG_DIR?.trim();
  return override === undefined || override.length === 0 ? join(home, '.miton') : override;
}
