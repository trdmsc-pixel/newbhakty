import { services } from './src/home/services';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const LANDING_PAGES = [
  ...services.map(service => ({
    file: service.path.slice(1) + '.html',
    path: service.path,
    title: service.heading + ' | The Chanting Studio',
    description: service.statement,
    noindex: false,
  })),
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
      const directory = (current: string) => services
        .filter(service => service.path !== current)
        .map(service => `<li><a href="${service.path}">${esc(service.label)}</a></li>`)
        .join('\n');
      const home = base.replace('<!-- service-links -->', directory('/'));
      fs.writeFileSync(indexPath, home);
      for (const p of LANDING_PAGES) {
        const url = `https://www.thechantingstudio.in${p.path}`;
        let html = home
          .replace(/<title>[^<]*<\/title>/, `<title>${esc(p.title)}</title>`)
          .replace(/(<meta name="description" content=")[^"]*(")/, `$1${esc(p.description)}$2`)
          .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(p.title)}$2`)
          .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(p.description)}$2`)
          .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${esc(p.title)}$2`)
          .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${esc(p.description)}$2`)
          .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
          .replace(/(<meta name="twitter:url" content=")[^"]*(")/, `$1${url}$2`)
          .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`);
        const service = services.find(item => item.path === p.path);
        if (service) {
          const schema = {
            '@context': 'https://schema.org',
            '@type': 'Service',
            name: service.heading,
            url,
            description: service.statement,
            provider: { '@id': 'https://www.thechantingstudio.in/#studio' },
          };
          const content = `
            <a href="/">The Chanting Studio</a>
            <h1>${esc(service.heading)}</h1>
            <p>${esc(service.statement)}</p>
            <h2>${esc(service.topic)}</h2>
            <p>${esc(service.example)}</p>
            <h2>Request a quote</h2>
            <p>${esc(service.brief)}</p>
            <a href="mailto:studio@thechantingstudio.in">Email your brief</a>
            <nav aria-label="Other services"><ul>${directory(p.path)}</ul></nav>`;
          html = html.replace(/<header>[\s\S]*?<\/main>/, '<main>' + content + '</main>')
            .replace('</head>', `<script type="application/ld+json">${JSON.stringify(schema)}</script></head>`);
        }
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
