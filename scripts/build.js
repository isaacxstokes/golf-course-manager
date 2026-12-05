'use strict';

// Bundles the React front end (client/) into public/, which the server serves.
//   npm run build
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const out = path.join(root, 'public');

async function main() {
  fs.mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(root, 'client', 'main.jsx')],
    bundle: true,
    minify: true,
    sourcemap: false,
    jsx: 'automatic',
    target: 'es2020',
    define: { 'process.env.NODE_ENV': '"production"' },
    nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
    outfile: path.join(out, 'app.js'),
    logLevel: 'info',
  });
  fs.copyFileSync(path.join(root, 'client', 'styles.css'), path.join(out, 'app.css'));
  fs.copyFileSync(path.join(root, 'client', 'index.html'), path.join(out, 'index.html'));
  console.log('Front end built into public/');
}

main().catch((err) => {
  console.error('Build failed:', err.message);
  process.exit(1);
});
