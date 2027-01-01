import { NextResponse } from 'next/server';

export const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function noStoreJson(
  body: unknown,
  init: number | { status?: number; headers?: HeadersInit } = 200,
): NextResponse {
  if (typeof init === 'number') {
    return NextResponse.json(body, { status: init, headers: NO_STORE_HEADERS });
  }
  const extra = init.headers ? Object.fromEntries(new Headers(init.headers).entries()) : undefined;
  return NextResponse.json(body, {
    status: init.status ?? 200,
    headers: extra ? { ...NO_STORE_HEADERS, ...extra } : NO_STORE_HEADERS,
  });
}

export function statusForDbError(code: string | undefined): number {
  if (code === 'P0002') return 404;
  if (code === '22023') return 400;
  if (code === '23505') return 409;
  if (code === '42501') return 403;
  return 500;
}

export function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === '23505';
}

export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_RE.test(value));
}

function serializeServerError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      ...(typeof (err as { code?: unknown }).code === 'string'
        ? { code: (err as { code?: string }).code }
        : {}),
    };
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    return {
      ...(typeof rec.code === 'string' ? { code: rec.code } : {}),
      ...(typeof rec.message === 'string' ? { message: rec.message } : {}),
      ...(typeof rec.details === 'string' ? { details: rec.details } : {}),
      ...(typeof rec.hint === 'string' ? { hint: rec.hint } : {}),
    };
  }
  return { message: String(err) };
}

/**
 * Logs structured error details server-side and returns a clean user-safe fallback message.
 * Never leaks raw Postgres/Supabase/internal messages to API clients.
 */
export function safeErrorMessage(err: unknown, fallback: string, context?: string): string {
  if (err != null) {
    const prefix = context ? `[API ${context}]` : '[API error]';
    console.error(prefix, serializeServerError(err));
  }
  return fallback;
}

export interface SafeApiErrorOptions {
  status?: number;
  context?: string;
  headers?: HeadersInit;
  extra?: Record<string, unknown>;
}

/**
 * Logs structured error details server-side and responds with a private, no-store
 * JSON payload containing only the clean user-safe fallback error string.
 */
export function safeApiError(
  err: unknown,
  fallback: string,
  options: number | SafeApiErrorOptions = 500,
): NextResponse {
  const opts: SafeApiErrorOptions = typeof options === 'number' ? { status: options } : options;
  const status = opts.status ?? 500;
  const message = safeErrorMessage(err, fallback, opts.context);
  const body = opts.extra ? { ...opts.extra, error: message } : { error: message };
  return noStoreJson(body, opts.headers ? { status, headers: opts.headers } : status);
}
