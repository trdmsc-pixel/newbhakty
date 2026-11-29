import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

/**
 * The site is a single-page app, so link previews (WhatsApp, LinkedIn, Meta) and
 * Google mostly read the static HTML. This writes one HTML file per ad landing
 * route with its own title, description and canonical (served by vercel.json).
 * On-page copy for these routes is still edited in the admin.
 */
const LANDING_PAGES: { file: string; path: string; title: string; description: string; noindex?: boolean }[] = [
  {
    file: 'brand-films.html',
    path: '/brand-films',
    title: 'Brand Films & AI Commercials — The Chanting Studio',
    description: 'Brand films, AI commercials and product explainers with cinema-grade craft and AI-speed delivery. Delhi → Worldwide.',
  },
  {
    file: 'epic-cinema.html',
    path: '/epic-cinema',
    title: 'Epic & Mythological Cinema — The Chanting Studio',
    description: 'Photoreal Indian epics — trailers, series, shorts and music videos — made by an AI-native cinematic studio in Delhi.',
  },
  {
    file: 'thank-you.html',
    path: '/thank-you',
    title: 'Brief received — The Chanting Studio',
    description: 'Thank you — your brief is with The Chanting Studio.',
    noindex: true,
  },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function landingPages(): Plugin {
  let outDir = 'dist';
  return {
    name: 'tcs-landing-pages',
    apply: 'build',
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const indexPath = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexPath)) return;
      const base = fs.readFileSync(indexPath, 'utf8');
      for (const p of LANDING_PAGES) {
        const url = `https://www.thechantingstudio.in${p.path}`;
        let html = base
          .replace(/<title>[^<]*<\/title>/, `<title>${esc(p.title)}</title>`)
          .replace(/(<meta name="description" content=")[^"]*(")/, `$1${esc(p.description)}$2`)
          .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(p.title)}$2`)
          .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(p.description)}$2`)
          .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${esc(p.title)}$2`)
          .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${esc(p.description)}$2`)
          .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
          .replace(/(<meta name="twitter:url" content=")[^"]*(")/, `$1${url}$2`)
          .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`);
        if (p.noindex) html = html.replace('</head>', '    <meta name="robots" content="noindex, nofollow" />\n  </head>');
        fs.writeFileSync(path.join(outDir, p.file), html);
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), landingPages()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify - file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
