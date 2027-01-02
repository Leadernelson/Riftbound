import { defineConfig } from 'vite';
import { generateSW } from 'workbox-build';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig({
  root: '.',
  base: '/Riftbound/',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  plugins: [
    {
      name: 'sw-generate',
      closeBundle: async () => {
        await generateSW({
          swDest: path.join(__dirname, 'dist', 'sw.js'),
          globDirectory: path.join(__dirname, 'dist'),
          globPatterns: ['**/*.{js,css,html,png,jpg,json,woff2}'],
          globIgnores: ['**/card-hashes.json'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/huggingface\.co/,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'card-images',
                expiration: { maxEntries: 200, maxAgeSeconds: 7 * 24 * 60 * 60 }
              }
            },
            {
              urlPattern: /card-hashes\.json$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'card-hashes',
                expiration: { maxEntries: 2, maxAgeSeconds: 30 * 24 * 60 * 60 }
              }
            }
          ]
        });
      }
    }
  ]
});
