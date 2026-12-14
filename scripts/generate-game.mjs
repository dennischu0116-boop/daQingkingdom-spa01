import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');
const outputDir = path.join(root, 'src', 'generated');
const fragments = [
  'ClientCore',
  'ClientPolicies',
  'ClientForeignNations',
  'ClientExpedition',
  'ClientContent',
  'ClientExpeditionC',
  'ClientDynastyLeaderboard',
  'ClientShell',
  'ClientRules',
  'ClientCourt',
  'ImageBeta',
  'ClientCityImages',
  'ClientPreferences',
  'ClientCinematics',
  'AppState',
  'AppModals',
  'AppGovernment',
  'AppRoyal',
  'AppExpedition',
  'AppWarAndMain'
];

const prelude = `// @ts-nocheck
/* 此檔由 scripts/generate-game.mjs 產生，請編輯根目錄的遊戲片段。 */
import React from 'react';
import * as ReactDOM from 'react-dom/client';
import '../base.css';
import './game.css';
import { installFirebaseBridge } from '../firebase/bridge';

globalThis.QING_IMAGE_BETA_ASSET_BASE = '/assets/characters/';
globalThis.QING_AUDIO_ASSET_BASE = '/assets/audio/';
globalThis.QING_CINEMATIC_ASSET_BASE = '/assets/cinematics/';
globalThis.QING_CITY_ASSET_BASE = '/assets/cities/';
globalThis.QING_FOREIGN_ASSET_BASE = '/assets/foreign/';
globalThis.QING_ITEM_ASSET_BASE = '/assets/items/';
installFirebaseBridge();
`;

const source = fragments.map(name => {
  const filename = path.join(root, `${name}.html`);
  if (!fs.existsSync(filename)) throw new Error(`缺少遊戲片段：${name}.html`);
  return `\n/* ===== ${name}.html ===== */\n${fs.readFileSync(filename, 'utf8')}\n`;
}).join('');

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(path.join(outputDir, 'Game.tsx'), prelude + source);
fs.copyFileSync(path.join(root, 'Styles.html'), path.join(outputDir, 'game.css'));
console.log(`Generated ${fragments.length} React fragments.`);
