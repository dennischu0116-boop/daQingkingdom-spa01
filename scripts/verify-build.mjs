import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'dist/index.html',
  'dist/assets/characters/manifest.json',
  'dist/assets/audio/manifest.json',
  'dist/assets/cities/manifest.json',
  'dist/assets/foreign/nations-1700.webp',
  'dist/assets/items/imperial-items-v2.png',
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

const generatedPath = path.join(root, 'src/generated/Game.tsx');
if (!fs.existsSync(generatedPath)) throw new Error('TypeScript React entry was not generated');
const generated = fs.readFileSync(generatedPath, 'utf8');
const firebaseBridge = fs.readFileSync(path.join(root, 'src/firebase/bridge.ts'), 'utf8');
const firestoreRules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
if (!generated.startsWith('// @ts-nocheck')) throw new Error('Generated legacy-compatible TSX prelude is missing');
if (generated.includes('cdn.tailwindcss.com') || generated.includes('unpkg.com/react')) {
  throw new Error('Runtime CDN dependency leaked into generated React source');
}
for (const fragment of ['ClientPolicies.html', 'ClientForeignNations.html', 'ClientExpedition.html',
  'ClientExpeditionC.html', 'ClientDynastyLeaderboard.html', 'ClientCityImages.html',
  'AppExpedition.html']) {
  if (!generated.includes(`===== ${fragment} =====`)) throw new Error(`Generated React source missing ${fragment}`);
}
if (!generated.includes('const APP_VERSION = "v1.7.10"')) throw new Error('SPA is not built from game version v1.7.10');
if (!generated.includes("cloudConfig.provider==='firebase'&&globalThis.qingFirebase?.loginWithGoogle")) {
  throw new Error('Firebase Google login is not wired into the v1.7.10 cloud panel');
}
for (const paidMarker of ['googlesyndication.com', 'doubleclick.net', 'adsbygoogle', 'ca-pub-']) {
  if (generated.includes(paidMarker)) throw new Error(`Paid advertising code leaked into free SPA: ${paidMarker}`);
}
for (const method of ['submitDynastyLeaderboardScore', 'getDynastyLeaderboard',
  'getDynastyLeaderboardAvatar', 'getExpeditionLeaderboard', 'syncRankedAttempts']) {
  if (!firebaseBridge.includes(method)) throw new Error(`Firebase bridge missing ${method}`);
}
if (!firestoreRules.includes('match /dynastyLeaderboards/{dynastyId}')) {
  throw new Error('Firestore rules are missing dynasty leaderboard permissions');
}
if (!firestoreRules.includes('match /rankedAttempts/{dynastyId}')) {
  throw new Error('Firestore rules are missing ranked battle receipt permissions');
}
if (!firestoreRules.includes("'sequence', 'lastDigest', 'updatedAt'")) {
  throw new Error('Ranked battle receipt rules are missing the fixed field allowlist');
}
console.log('Verified TypeScript SPA, Firebase files, and static assets.');
