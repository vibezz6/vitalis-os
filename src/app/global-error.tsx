'use client';

import { useEffect } from 'react';
import Link from 'next/link';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[MalexOS] Global error boundary caught:', error);
  }, [error]);

  return (
    <html lang="en" className="dark h-full antialiased">
      <body
        style={{
          margin: 0,
          minHeight: '100dvh',
          backgroundColor: '#0e0e0e',
          color: '#e5e2e1',
          fontFamily:
            'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px 16px',
        }}
      >
        <main
          role="alert"
          aria-labelledby="global-error-heading"
          style={{
            width: '100%',
            maxWidth: '448px',
            borderRadius: '16px',
            border: '1px solid #2a292d',
            backgroundColor: '#141313',
            padding: '24px',
            boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '11px',
              color: '#9a9695',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '9999px',
                backgroundColor: '#e5e2e1',
                display: 'inline-block',
              }}
            />
            <span>MalexOS</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <h1
              id="global-error-heading"
              style={{
                margin: 0,
                fontSize: '22px',
                lineHeight: '28px',
                fontWeight: 500,
                color: '#e5e2e1',
              }}
            >
              MalexOS hit an unexpected snag
            </h1>
            <p
              style={{
                margin: 0,
                fontSize: '14px',
                lineHeight: '22px',
                color: '#9a9695',
              }}
            >
              Your data is stored safely. Reload the workspace in one click to pick up where you
              left off.
            </p>
          </div>

          {error.digest ? (
            <p
              style={{
                margin: 0,
                fontSize: '11px',
                color: '#9a9695',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            >
              Ref: {error.digest}
            </p>
          ) : null}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '4px' }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                minHeight: '44px',
                padding: '0 18px',
                borderRadius: '9999px',
                border: 'none',
                backgroundColor: '#e5e2e1',
                color: '#0e0e0e',
                fontSize: '14px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              Reload MalexOS
            </button>
            <Link
              href="/"
              style={{
                minHeight: '44px',
                padding: '0 18px',
                borderRadius: '9999px',
                border: '1px solid #2a292d',
                backgroundColor: '#1c1b1c',
                color: '#e5e2e1',
                fontSize: '13px',
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                textDecoration: 'none',
              }}
            >
              Open Home
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
