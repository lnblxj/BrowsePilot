export interface ServerConfig {
  host: string;
  port: number;
  token: string | undefined;
  commandTimeoutMs: number;
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.BROWSER_TOOL_HOST ?? "127.0.0.1",
    port: readPositiveInt(env.BROWSER_TOOL_PORT, 17777),
    token: env.BROWSER_TOOL_TOKEN || undefined,
    commandTimeoutMs: readPositiveInt(env.BROWSER_TOOL_COMMAND_TIMEOUT_MS, 15000)
  };
}
