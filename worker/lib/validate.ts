import type { Context } from 'hono';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly fields?: Record<string, string>) {
    super(message);
  }
}

/** Parses a JSON body with a zod schema or throws a 400 with per-field messages. */
export async function jsonBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'Request body must be JSON');
  }
  const res = schema.safeParse(raw);
  if (!res.success) {
    const fields: Record<string, string> = {};
    for (const i of res.error.issues) fields[i.path.join('.') || 'form'] ??= i.message;
    throw new HttpError(400, Object.values(fields)[0] ?? 'Invalid input', fields);
  }
  return res.data;
}

export const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
export const password = z.string().min(8, 'Password must be at least 8 characters').max(200);
