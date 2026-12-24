import { execSync } from 'node:child_process';
import type { Server } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { attachRelay } from './server/relay.ts';
import { olderPdf, pdfDecoders } from './tools/pdf-older.ts';
import { versioning } from './tools/versioning.ts';
import { randomBytes } from 'node:crypto';
import { scramble } from './src/net/scramble.ts';

/**
 * The built-in relay settings (TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL, TURN_API; the older VITE_TURN_* names
 * too), scrambled for the page. They are taken out of the environment first: Vite copies every VITE_ variable into
 * the page as plain text wherever the code reads its environment as a whole.
 */
function builtInTurn(): string {
  const take = (name: string): string => {
    const v = process.env[`TURN_${name}`] || process.env[`VITE_TURN_${name}`] || '';
    delete process.env[`VITE_TURN_${name}`];
    return v.trim();
  };
  const t = { urls: take('URLS'), username: take('USERNAME'), credential: take('CREDENTIAL'), api: take('API') };
  return scramble(t, randomBytes(24));
}
const TURN = builtInTurn();

/** The local publish/subscribe relay (server/relay.ts) on the dev and preview servers, for `?relay=local`. */
function localRelay(): Plugin {
  return {
    name: 'sonora-local-relay',
    configureServer(server) {
      if (server.httpServer) attachRelay(server.httpServer as Server);
    },
    configurePreviewServer(server) {
      if (server.httpServer) attachRelay(server.httpServer as Server);
    },
  };
}

function gitVersion(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

/** Injects web analytics snippet and event bridge when analytics variables are provided. */
function webAnalytics(): Plugin {
  return {
    name: 'sonora-analytics',
    transformIndexHtml(html) {
      const site = process.env.VITE_TIDESIGHT_SITE_ID || process.env.TIDESIGHT_SITE_ID;
      const url = process.env.VITE_TIDESIGHT_URL || process.env.TIDESIGHT_URL;
      if (!site || !url) return html;
      const snippet = [
        '    <!-- Web analytics -->',
        '    <script>window.tidesight=typeof tidesight=="function"?tidesight:function(){(tidesight.q=tidesight.q||[]).push(arguments)};</script>',
        `    <script async src="${url}" data-site="${site}"></script>`,
        '    <script>window.addEventListener("app:event",function(e){var d=e.detail||{};if(typeof tidesight=="function"){tidesight("track",d.name,d.props,d.value)}else if(window.tidesight&&window.tidesight.q){window.tidesight.q.push(["track",d.name,d.props,d.value])}});</script>',
      ].join('\n');
      return html.replace('</head>', `${snippet}\n  </head>`);
    },
  };
}

const BRAND = '#0f0e13';

/**
 * The page, as the service worker keeps it: always the newest one online, the last one seen when offline (or when the
 * network takes too long). One copy, whatever its address says after the "?" (a phone's camera link is another one each
 * time): of several, an old one could come first, whose scripts are gone. (These functions are copied into the service
 * worker as they are: they can use nothing from here.)
 */
export const PAGE = {
  cacheName: 'sonora-pages-v1',
  networkTimeoutSeconds: 5,
  expiration: { maxEntries: 1 },
  plugins: [{ cacheKeyWillBeUsed: async ({ request }: { request: Request }) => request.url.split(/[?#]/)[0] }],
};

export default defineConfig({
  // relative URLs: the same build works on GitHub Pages (/sonora-live/), a custom domain or a sub-folder
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '1.0.0'),
    __APP_COMMIT__: JSON.stringify(gitVersion()),
    __TURN__: JSON.stringify(TURN),
  },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  plugins: [
    localRelay(),
    versioning(),
    pdfDecoders(),
    olderPdf(),
    webAnalytics(),
    VitePWA({
      // registered by src/app/update.ts, which also decides when a page reloads (never during a lesson)
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: './',
        name: 'Sonora Live',
        short_name: 'Sonora',
        description:
          'Remote music lessons, peer to peer: pure instrument sound, low-latency video and two-way MIDI between teacher and student.',
        lang: 'en',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: BRAND,
        theme_color: BRAND,
        categories: ['education', 'music', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        screenshots: [
          {
            src: 'social/screenshot-wide.webp',
            sizes: '1600x900',
            type: 'image/webp',
            form_factor: 'wide',
            label: 'A piano lesson',
          },
          {
            src: 'social/screenshot-narrow.webp',
            sizes: '780x1688',
            type: 'image/webp',
            form_factor: 'narrow',
            label: 'The lesson on a phone',
          },
        ],
      },
      workbox: {
        // the app's code is precached for offline use; pages are not (they come from the network first, below)
        globPatterns: ['**/*.{js,css,svg,woff2,webmanifest,wasm}', 'icons/*.png'],
        // the background blur's segmentation (11 MB): fetched the first time blur is turned on, then kept (below)
        // the decoders and tables of pdf.js (3 MB, 180 files): fetched when a PDF needs one, then kept (below)
        globIgnores: [
          'notify-sw.js',
          'piano/**',
          'social/**',
          'emoji/**',
          'assets/selfie_segmentation*',
          'assets/{jbig2,openjpeg}-*.wasm',
          'assets/pdf-worker-*',
          'assets/pdf-decoders-*/**',
        ],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: null,
        // what a tap on a notification does (Android)
        importScripts: ['notify-sw.js'],
        // a new version takes over at once (the running page decides when to reload: src/app/update.ts)
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // the background blur's model and WebAssembly (hashed names: a new version is a new file)
            urlPattern: ({ url }) => url.pathname.includes('/assets/selfie_segmentation'),
            handler: 'CacheFirst',
            options: { cacheName: 'sonora-blur-v1', expiration: { maxEntries: 12 } },
          },
          {
            // what pdf.js loads for a score: its worker (1.3 MB), decoders, fonts (hashed names, as above)
            urlPattern: ({ url }) =>
              /\/assets\/(pdf-worker|pdf-decoders|jbig2|openjpeg|Foxit|LiberationSans)|\/assets\/[^/]*\.bcmap$/.test(
                url.pathname,
              ),
            handler: 'CacheFirst',
            options: { cacheName: 'sonora-pdf-v1', expiration: { maxEntries: 40 } },
          },
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: PAGE,
          },
          {
            // emoji names in the language in use (the picker then keeps them in IndexedDB); ?v= changes with them
            urlPattern: ({ url }) => url.pathname.includes('/emoji/'),
            handler: 'CacheFirst',
            options: { cacheName: 'sonora-emoji-v1', expiration: { maxEntries: 4 } },
          },
          {
            // ?v= changes with the samples, so a cached sample is never outdated
            urlPattern: ({ url }) => url.pathname.includes('/piano/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'sonora-piano-v1',
              expiration: { maxEntries: 500 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  // (the development server finds out about a worker's imports only when it runs, and would reload the page then)
  optimizeDeps: { exclude: ['pdfjs-dist/legacy/build/pdf.worker.min.mjs'] },
  worker: { plugins: () => [olderPdf()] },
  server: {
    host: true,
    port: 5173,
    watch: { ignored: ['**/test-results/**', '**/dist/**', '**/tmp/**'] },
  },
  preview: { host: true, port: 4173 },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
    assetsInlineLimit: 4096,
  },
});
