import { ImageResponse } from 'next/og';

export const size = { width: 512, height: 512 };
export const contentType = 'image/png';

export default function Icon() {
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
          borderRadius: 112,
        }}
      >
        <div
          style={{
            width: 352,
            height: 352,
            borderRadius: 999,
            border: '8px solid #2A292D',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'radial-gradient(circle at 50% 50%, #201F20 0%, #0E0E0E 72%)',
          }}
        >
          <div
            style={{
              width: 96,
              height: 96,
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
