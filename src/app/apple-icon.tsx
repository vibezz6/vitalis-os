import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0E0E0E',
        }}
      >
        <div
          style={{
            width: 124,
            height: 124,
            borderRadius: 999,
            border: '3px solid #2A292D',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'radial-gradient(circle at 50% 50%, #201F20 0%, #0E0E0E 72%)',
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 999,
              background: '#E5E2E1',
            }}
          />
        </div>
      </div>
    ),
    { ...size },
  );
}
