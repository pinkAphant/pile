export type WorkerEnv = Env;

export function getBotSecret(env: Env): string | undefined {
  return (env as { BOT_SECRET?: string }).BOT_SECRET;
}
