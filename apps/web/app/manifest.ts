import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Traitors',
    short_name: 'Traitors',
    description: 'A game of trust and betrayal for friends.',
    start_url: '/',
    display: 'standalone',
    background_color: '#0b0a0c',
    theme_color: '#0b0a0c',
    orientation: 'portrait',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
