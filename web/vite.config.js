import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Service Worker tự viết — không dùng generateSW của workbox
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectManifest: {
        // Chỉ precache assets tĩnh chính
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: ['**/node_modules/**'],
      },
      manifest: {
        name: 'TaskFlow — Lịch trình công việc',
        short_name: 'TaskFlow',
        description: 'Quản lý lịch trình công việc cá nhân (UTC+7)',
        theme_color: '#4f46e5',
        background_color: '#f8fafc',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: '/',
        scope: '/',
        lang: 'vi',
        icons: [
          { src: '/icons/icon192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        screenshots: [],
        categories: ['productivity'],
      },
      devOptions: {
        // Bật SW trong dev để test được push notification
        enabled: true,
        type: 'module',
      },
    }),
  ],
  server: {
    port: 5173,
    open: false,
  },
});
