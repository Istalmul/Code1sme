// Structured logs for Workers Logs / `wrangler tail`. Never pass tokens, passwords or message bodies.
type Fields = Record<string, unknown>;
const emit = (level: string, fields: Fields, msg?: string) =>
  console[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'](JSON.stringify({ level, msg, ...fields }));

export const log = {
  info: (f: Fields, msg?: string) => emit('info', f, msg),
  warn: (f: Fields, msg?: string) => emit('warn', f, msg),
  error: (f: Fields, msg?: string) => emit('error', f, msg),
};
export type Logger = typeof log;

/** Keep the last 4 digits of a phone number for logs. */
export const mask = (phone: string) => (phone.length > 4 ? `***${phone.slice(-4)}` : '***');
