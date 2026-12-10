import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'dist/index.html',
  'dist/assets/characters/manifest.json',
  'dist/assets/audio/manifest.json',
  'firebase.json',
  'firestore.rules',
  'firestore.indexes.json'
];

for (const relative of required) {
  if (!fs.existsSync(path.join(root, relative))) throw new Error(`Build missing ${relative}`);
}

const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
if (!html.includes('type="module"')) throw new Error('Vite module entry was not generated');
if (html.includes('<?!=')) throw new Error('Apps Script template syntax leaked into the SPA build');

const generated = fs.readFileSync(path.join(root, 'src/generated/Game.jsx'), 'utf8');
if (generated.includes('cdn.tailwindcss.com') || generated.includes('unpkg.com/react')) {
  throw new Error('Runtime CDN dependency leaked into generated React source');
}
console.log('Verified production SPA, Firebase files, and static assets.');
