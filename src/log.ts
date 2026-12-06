// Structured logs for Workers Logs / `wrangler tail`. Callers never pass tokens or message bodies.
type Fields = Record<string, unknown>;
const emit = (level: string, fields: Fields, msg?: string) =>
  console[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'](JSON.stringify({ level, msg, ...fields }));

export const log = {
  info: (f: Fields, msg?: string) => emit('info', f, msg),
  warn: (f: Fields, msg?: string) => emit('warn', f, msg),
  error: (f: Fields, msg?: string) => emit('error', f, msg),
};
export type Logger = typeof log;
