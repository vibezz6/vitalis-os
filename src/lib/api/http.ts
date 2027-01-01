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
