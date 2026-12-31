import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'MalexOS',
    short_name: 'MalexOS',
    description:
      'Private Monochrome Obsidian personal operating system unifying real WHOOP physiology, workouts, study sessions, hydration, and daily journaling.',
    start_url: '/',
    display: 'standalone',
    background_color: '#0E0E0E',
    theme_color: '#0E0E0E',
    icons: [
      {
        src: '/icon',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/apple-icon',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
    shortcuts: [
      { name: 'Home', url: '/', description: 'Daily WHOOP vitals, water bottles, and quick notes' },
      { name: 'Today', url: '/today', description: 'Top 3 priorities, focus timer, daily protocol, and horizons' },
      { name: 'Journal', url: '/journal', description: 'Day-centric archive and quick notes' },
      { name: 'Workout', url: '/workout', description: 'WHOOP workouts and training log' },
      { name: 'Charts', url: '/charts', description: 'Trends and physiological architecture' },
    ],
    share_target: {
      action: '/capture',
      method: 'GET',
      params: {
        title: 'title',
        text: 'notes',
        url: 'url',
      },
    },
  };
}
