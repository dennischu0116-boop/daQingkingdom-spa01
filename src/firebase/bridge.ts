import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  linkWithPopup,
  onAuthStateChanged,
  setPersistence,
  signInAnonymously,
  signInWithCredential,
  signInWithPopup,
  signOut
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  runTransaction,
  setDoc,
  where
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

const configured = ['apiKey', 'authDomain', 'projectId', 'appId'].every(key => Boolean(firebaseConfig[key]));
const app = configured ? initializeApp(firebaseConfig) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let authReadyPromise;
if (auth) {
  authReadyPromise = setPersistence(auth, browserLocalPersistence)
    .then(() => new Promise(resolve => {
      const unsubscribe = onAuthStateChanged(auth, user => {
        unsubscribe();
        resolve(user);
      });
    }));
} else {
  authReadyPromise = Promise.resolve(null);
}

const failUnconfigured = () => {
  throw new Error('Firebase 尚未設定。請依 .env.example 填入 VITE_FIREBASE_* 環境變數。');
};

const cleanText = (value, maxLength, fallback = '') => {
  const result = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength);
  return result || fallback;
};
const safeNumber = (value, max = Number.MAX_SAFE_INTEGER) => {
  const result = Number(value);
  return Number.isFinite(result) ? Math.max(0, Math.min(max, result)) : 0;
};
const randomId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`;
const userResult = user => ({
  id: user.uid,
  name: user.displayName || user.email?.split('@')[0] || 'Firebase 玩家',
  email: user.email || ''
});

async function currentUser({ googleRequired = false } = {}) {
  if (!configured) failUnconfigured();
  await authReadyPromise;
  let user = auth.currentUser;
  if (!user && !googleRequired) user = (await signInAnonymously(auth)).user;
  if (!user) throw new Error('請先登入 Google 帳號。');
  if (googleRequired && user.isAnonymous) throw new Error('請先登入 Google 帳號。');
  return user;
}

async function loginWithGoogle() {
  if (!configured) failUnconfigured();
  await authReadyPromise;
  let credential;
  if (auth.currentUser?.isAnonymous) {
    try {
      credential = await linkWithPopup(auth.currentUser, googleProvider);
    } catch (error) {
      if (!['auth/credential-already-in-use', 'auth/email-already-in-use'].includes(error.code)) throw error;
      const googleCredential = GoogleAuthProvider.credentialFromError(error);
      if (!googleCredential) throw error;
      credential = await signInWithCredential(auth, googleCredential);
    }
  } else if (auth.currentUser) {
    credential = { user: auth.currentUser };
  } else {
    credential = await signInWithPopup(auth, googleProvider);
  }
  const user = credential.user;
  return { ok: true, sessionToken: user.uid, user: userResult(user) };
}

const payloadBytes = value => new TextEncoder().encode(value).byteLength;
async function gzipToBase64(text) {
  if (typeof CompressionStream === 'undefined') return '';
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}
async function gunzipFromBase64(value) {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}
async function encodePayload(input) {
  let json;
  try {
    json = JSON.stringify(input);
  } catch {
    throw new Error('遊戲存檔包含無法序列化的資料，請重新整理後再試。');
  }
  if (!json) throw new Error('遊戲存檔內容為空，無法上傳。');
  const payload = JSON.parse(json);
  if (payloadBytes(json) <= 650_000) return { payload, payloadEncoding: 'object', payloadCompressed: '' };
  const compressed = await gzipToBase64(json);
  if (!compressed || payloadBytes(compressed) > 850_000) {
    throw new Error('存檔資料超過 Firestore 單筆 1 MiB 上限，請移除過大的自訂圖片後重試。');
  }
  return { payload: null, payloadEncoding: 'gzip-base64', payloadCompressed: compressed };
}
async function decodePayload(data) {
  if (data.payloadEncoding === 'gzip-base64') return JSON.parse(await gunzipFromBase64(data.payloadCompressed));
  return data.payload;
}

function requirePayload(payload) {
  const game = payload?.gameState;
  if (!game || typeof game !== 'object' || !Array.isArray(payload.logs) || !Array.isArray(game.ministers) ||
      !Array.isArray(game.provinces) || !String(game.gameId || '').trim()) {
    throw new Error('遊戲存檔資料格式不正確');
  }
  return game;
}
function dynastyId(game) {
  return String(game.dynastyId || `dynasty_${game.gameId}`);
}
function saveSummary(game) {
  return {
    eraName: cleanText(game.eraName, 40),
    year: safeNumber(game.year, 100000),
    gameId: cleanText(game.gameId, 120),
    dynastyId: dynastyId(game),
    emperorName: cleanText(game.playerName, 80),
    treasury: safeNumber(game.treasury, 1e15),
    ministerCount: Array.isArray(game.ministers) ? game.ministers.length : 0,
    consortCount: Array.isArray(game.consorts) ? game.consorts.length : 0,
    descendantCount: Array.isArray(game.childrenList) ? game.childrenList.length : 0,
    unified: Boolean(game.gameWon || game.unificationGameId),
    campaignRulesVersion: Number(game.campaignVersion) === 1 ? 1 : 0
  };
}
function publicSlot(data) {
  const { payload, payloadCompressed, payloadEncoding, ownerUid, ...slot } = data;
  return slot;
}

async function listCloudSaves() {
  const user = await currentUser({ googleRequired: true });
  const snapshot = await getDocs(collection(db, 'users', user.uid, 'saves'));
  const slots = snapshot.docs.map(item => publicSlot(item.data())).sort((a, b) => a.slot - b.slot);
  return { ok: true, user: userResult(user), slots, serverNow: Date.now() };
}
async function loadCloudSave(_token, slot, expectedRevision, expectedIdentity) {
  const user = await currentUser({ googleRequired: true });
  const target = doc(db, 'users', user.uid, 'saves', String(slot));
  const snapshot = await getDoc(target);
  if (!snapshot.exists()) return { ok: false, conflict: true, error: '雲端槽位已變更，請重新整理。' };
  const data = snapshot.data();
  if ((expectedRevision != null && Number(expectedRevision) !== data.revision) ||
      (expectedIdentity && expectedIdentity !== data.slotIdentity)) {
    return { ok: false, conflict: true, error: '存檔已變更，請核對清單後再讀取。' };
  }
  return { ok: true, userId: user.uid, ...publicSlot(data), payload: await decodePayload(data), serverNow: Date.now() };
}
async function saveCloudGame(_token, slot, name, payload, expectedRevision, expectedGameId, expectedIdentity, creationId, replaceExisting) {
  const user = await currentUser({ googleRequired: true });
  const game = requirePayload(payload);
  const summary = saveSummary(game);
  const label = cleanText(name, 60, `${summary.eraName || '王朝'}存檔`);
  const expected = Number(expectedRevision);
  if (!Number.isInteger(expected) || expected < 0) throw new Error('存檔版本無效');
  const encoded = await encodePayload(payload);
  const target = doc(db, 'users', user.uid, 'saves', String(slot));
  const result = await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(target);
    const old = snapshot.exists() ? snapshot.data() : null;
    if ((old && old.revision !== expected) || (!old && expected !== 0)) {
      throw Object.assign(new Error('CONFLICT：雲端槽位已變更，請重新整理或讀取最新存檔。'), { conflict: true });
    }
    if (replaceExisting && (!old || !expectedIdentity || old.slotIdentity !== expectedIdentity)) {
      throw Object.assign(new Error('CONFLICT：找不到可安全取代的原槽位。'), { conflict: true });
    }
    if (!replaceExisting && old && (old.dynastyId !== summary.dynastyId ||
        (expectedGameId && old.gameId !== String(expectedGameId)) ||
        (expectedIdentity && old.slotIdentity !== expectedIdentity))) {
      throw Object.assign(new Error('CONFLICT：此槽位屬於另一份存檔，已停止覆蓋。'), { conflict: true });
    }
    const revision = expected + 1;
    const updatedAt = Date.now();
    const record = {
      ownerUid: user.uid,
      slot: Number(slot),
      name: label,
      revision,
      updatedAt,
      slotIdentity: old?.slotIdentity || randomId(),
      creationId: old?.creationId || String(creationId || summary.gameId).slice(0, 160),
      ...summary,
      ...encoded
    };
    transaction.set(target, record);
    return record;
  });
  return { ok: true, userId: user.uid, ...publicSlot(result), summary: publicSlot(result), serverNow: Date.now() };
}
async function renameCloudSave(_token, slot, name, expectedRevision, expectedIdentity) {
  const user = await currentUser({ googleRequired: true });
  const target = doc(db, 'users', user.uid, 'saves', String(slot));
  const result = await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(target);
    if (!snapshot.exists()) throw Object.assign(new Error('CONFLICT：槽位已變更。'), { conflict: true });
    const old = snapshot.data();
    if (old.revision !== Number(expectedRevision) || (expectedIdentity && old.slotIdentity !== expectedIdentity)) {
      throw Object.assign(new Error('CONFLICT：雲端版本已變更，請重新整理。'), { conflict: true });
    }
    const next = { ...old, name: cleanText(name, 60, old.name), revision: old.revision + 1, updatedAt: Date.now() };
    transaction.set(target, next);
    return next;
  });
  return { ok: true, ...publicSlot(result) };
}
async function deleteCloudSave(_token, slot, expectedRevision, expectedIdentity) {
  const user = await currentUser({ googleRequired: true });
  const target = doc(db, 'users', user.uid, 'saves', String(slot));
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(target);
    if (!snapshot.exists()) throw Object.assign(new Error('CONFLICT：槽位已變更。'), { conflict: true });
    const old = snapshot.data();
    if (old.revision !== Number(expectedRevision) || (expectedIdentity && old.slotIdentity !== expectedIdentity)) {
      throw Object.assign(new Error('CONFLICT：雲端版本已變更，請重新整理。'), { conflict: true });
    }
    transaction.delete(target);
  });
  return { ok: true };
}

async function isAnnouncementAdmin(user) {
  if (!user || user.isAnonymous) return false;
  const snapshot = await getDoc(doc(db, 'admins', user.uid));
  return snapshot.exists() && snapshot.data().enabled === true;
}
async function getAnnouncements() {
  if (!configured) return { ok: true, announcements: [] };
  const snapshot = await getDocs(query(collection(db, 'announcements'), where('status', '==', 'published')));
  const now = Date.now();
  const announcements = snapshot.docs.map(item => item.data()).filter(item => item.status === 'published' &&
    (!Number(item.startAt) || Number(item.startAt) <= now) && (!Number(item.endAt) || Number(item.endAt) >= now))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || Number(b.updatedAt) - Number(a.updatedAt))
    .slice(0, 50).map(({ updatedBy, status, ...item }) => item);
  return { ok: true, announcements };
}
async function listAnnouncementAdmin() {
  const user = await currentUser({ googleRequired: true });
  if (!await isAnnouncementAdmin(user)) throw new Error('此 Google 帳號沒有公告管理權限');
  const snapshot = await getDocs(collection(db, 'announcements'));
  const announcements = snapshot.docs.map(item => item.data())
    .sort((a, b) => Number(b.updatedAt || b.createdAt) - Number(a.updatedAt || a.createdAt)).slice(0, 100);
  return { ok: true, announcements };
}
async function canManageAnnouncements() {
  const user = await currentUser({ googleRequired: true });
  return { ok: true, allowed: await isAnnouncementAdmin(user) };
}
async function saveAnnouncement(_token, input) {
  const user = await currentUser({ googleRequired: true });
  if (!await isAnnouncementAdmin(user)) throw new Error('此 Google 帳號沒有公告管理權限');
  const id = cleanText(input?.id || randomId(), 80).replace(/[^a-zA-Z0-9_-]/g, '');
  const target = doc(db, 'announcements', id);
  const old = await getDoc(target);
  const title = cleanText(input?.title, 100);
  const body = cleanText(input?.body, 1500);
  if (!title || !body) throw new Error('請填寫公告標題與內容');
  const startAt = safeNumber(input?.startAt), endAt = safeNumber(input?.endAt);
  if (startAt && endAt && endAt < startAt) throw new Error('下架時間不可早於發布時間');
  const announcement = {
    id,
    title,
    body,
    status: ['draft', 'published', 'archived'].includes(input?.status) ? input.status : 'draft',
    pinned: Boolean(input?.pinned),
    startAt,
    endAt,
    createdAt: old.exists() ? old.data().createdAt : Date.now(),
    updatedAt: Date.now(),
    updatedBy: user.email || user.uid
  };
  await setDoc(target, announcement);
  return { ok: true, announcement };
}
async function deleteAnnouncement(_token, id) {
  const user = await currentUser({ googleRequired: true });
  if (!await isAnnouncementAdmin(user)) throw new Error('此 Google 帳號沒有公告管理權限');
  await deleteDoc(doc(db, 'announcements', cleanText(id, 80)));
  return { ok: true };
}

const rankKey = record => `${record.gameMode}_${record.campaignRulesVersion}_${record.specialConsortRulesVersion}_${record.gameId}`;
function challengePerformance(record) {
  const points = safeNumber(record.challengePoints, 27);
  const totalStages = Number(record.campaignRulesVersion) === 1 ? 25 : 10;
  const progress = Math.min(totalStages, record.gameWon ? totalStages : safeNumber(record.challengeProgress, totalStages));
  const progressScore = Math.round(progress / totalStages * 1000) / 10;
  const years = safeNumber(record.years, 100000);
  const survivalScore = Math.round((Math.min(years, 10) * 2 + Math.min(Math.max(years - 10, 0), 20)) * 10) / 10;
  const treasury = safeNumber(record.maxTreasury, 1e15);
  const treasuryScore = treasury <= 1000 ? 0 : Math.min(15, Math.log(treasury / 1000) / Math.log(20) * 15);
  const populationScore = Math.max(0, Math.min(15, (safeNumber(record.challengeMaxPopulation) - 3000) / 3000 * 15));
  const armyScore = Math.max(0, Math.min(15, (safeNumber(record.challengeMaxArmy) - 50) / 250 * 15));
  const governanceScore = Math.max(0, (Math.min(100, safeNumber(record.challengeMaxStability)) - 70) / 30 * 10) +
    Math.min(17, safeNumber(record.challengeMaxTechCount)) / 17 * 5;
  const developmentScore = Math.round((treasuryScore + populationScore + armyScore + governanceScore) * 10) / 10;
  const victoryBonus = record.gameWon ? 20 : 0;
  return {
    ...record,
    challengeTotalStages: totalStages,
    challengeProgress: progress,
    challengeProgressScore: progressScore,
    challengeSurvivalScore: survivalScore,
    challengeDevelopmentScore: developmentScore,
    challengeVictoryBonus: victoryBonus,
    challengeMultiplier: Math.round((1 + points / 27) * 100) / 100,
    challengeTotalScore: Math.round((progressScore + survivalScore + developmentScore + victoryBonus) * (1 + points / 27))
  };
}
function normalizeLeaderboard(input, uid) {
  const mode = input?.gameMode === 'challenge' ? 'challenge' : 'standard';
  const gameId = cleanText(input?.gameId, 90);
  if (!/^run_[A-Za-z0-9_-]{1,80}$/.test(gameId)) throw new Error('缺少有效的遊戲編號，請重新開始遊戲');
  let record = {
    ...input,
    authorUid: uid,
    gameMode: mode,
    gameId,
    name: cleanText(input.name, 30, '無名氏'),
    eraName: cleanText(input.eraName, 20, '天命'),
    years: safeNumber(input.years, 100000),
    maxMinisterScore: safeNumber(input.maxMinisterScore, 100000),
    maxMinisterName: cleanText(input.maxMinisterName, 40, '無'),
    maxChildScore: safeNumber(input.maxChildScore, 100000),
    maxChildName: cleanText(input.maxChildName, 40, '無'),
    timestamp: Date.now(),
    gameWon: Boolean(input.gameWon),
    winYears: safeNumber(input.winYears, 100000),
    dynastyId: cleanText(input.dynastyId, 120),
    unificationOwnerGameId: cleanText(input.unificationOwnerGameId, 120),
    maxTreasury: safeNumber(input.maxTreasury, 1e15),
    maxConsortCount: safeNumber(input.maxConsortCount, 100000),
    maxDescendantCount: safeNumber(input.maxDescendantCount, 100000),
    avatarKind: ['builtin', 'royal', 'custom'].includes(input.avatarKind) ? input.avatarKind : '',
    avatarValue: cleanText(input.avatarValue, 18000),
    campaignRulesVersion: Number(input.campaignRulesVersion) === 0 ? 0 : 1,
    specialConsortRulesVersion: Number(input.specialConsortRulesVersion) === 1 ? 1 : 0
  };
  if (record.unificationOwnerGameId && record.unificationOwnerGameId !== record.gameId) {
    record.gameWon = false;
    record.winYears = 0;
  }
  if (mode === 'challenge') record = challengePerformance(record);
  return record;
}
function mergeLeaderboard(old, incoming) {
  if (old.authorUid !== incoming.authorUid) throw new Error('這個遊戲編號已由其他帳號使用');
  const newest = incoming.years >= old.years ? incoming : old;
  const older = newest === incoming ? old : incoming;
  const merged = {
    ...newest,
    maxTreasury: Math.max(old.maxTreasury || 0, incoming.maxTreasury || 0),
    maxConsortCount: Math.max(old.maxConsortCount || 0, incoming.maxConsortCount || 0),
    maxDescendantCount: Math.max(old.maxDescendantCount || 0, incoming.maxDescendantCount || 0),
    maxMinisterScore: Math.max(old.maxMinisterScore || 0, incoming.maxMinisterScore || 0),
    maxChildScore: Math.max(old.maxChildScore || 0, incoming.maxChildScore || 0),
    winYears: old.winYears > 0 ? old.winYears : incoming.winYears,
    gameWon: Boolean(old.gameWon || incoming.gameWon),
    timestamp: Date.now()
  };
  if (older.maxMinisterScore > newest.maxMinisterScore) merged.maxMinisterName = older.maxMinisterName;
  if (older.maxChildScore > newest.maxChildScore) merged.maxChildName = older.maxChildName;
  return merged.gameMode === 'challenge' ? challengePerformance(merged) : merged;
}
async function submitLeaderboardScore(input) {
  const user = await currentUser();
  const incoming = normalizeLeaderboard(input, user.uid);
  const target = doc(db, 'leaderboards', rankKey(incoming));
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(target);
    transaction.set(target, snapshot.exists() ? mergeLeaderboard(snapshot.data(), incoming) : incoming);
  });
  return { ok: true, updated: true };
}
function publicLeaderboard(record) {
  const { authorUid, avatarValue, ...result } = record;
  return { ...result, avatarValue: record.avatarKind === 'custom' ? '' : avatarValue,
    hasCustomAvatar: record.avatarKind === 'custom' };
}
function leaderboardRankings(records, mode) {
  const tie = (a, b) => Number(a.timestamp) - Number(b.timestamp);
  if (mode === 'challenge') {
    return {
      MERIT: records.filter(item => item.challengeTotalScore > 0).sort((a, b) => b.challengeTotalScore - a.challengeTotalScore || tie(a, b)),
      WORLD: records.filter(item => item.gameWon).sort((a, b) => (a.winYears || 9999) - (b.winYears || 9999) || tie(a, b)),
      MINISTER: records.filter(item => item.maxMinisterScore > 0).sort((a, b) => b.maxMinisterScore - a.maxMinisterScore || tie(a, b)),
      CHILD: records.filter(item => item.maxChildScore > 0).sort((a, b) => b.maxChildScore - a.maxChildScore || tie(a, b)),
      MONEY: records.filter(item => item.maxTreasury > 0).sort((a, b) => b.maxTreasury - a.maxTreasury || tie(a, b)),
      CONSORT: records.filter(item => item.maxConsortCount > 0).sort((a, b) => b.maxConsortCount - a.maxConsortCount || tie(a, b)),
      DESCENDANT: records.filter(item => item.maxDescendantCount > 0).sort((a, b) => b.maxDescendantCount - a.maxDescendantCount || tie(a, b)),
      REIGN: records.filter(item => item.years > 0).sort((a, b) => b.years - a.years || tie(a, b))
    };
  }
  return {
    WORLD: records.filter(item => item.gameWon).sort((a, b) => (a.winYears || 9999) - (b.winYears || 9999) || tie(a, b)),
    MINISTER: records.filter(item => item.maxMinisterScore > 0).sort((a, b) => b.maxMinisterScore - a.maxMinisterScore || tie(a, b)),
    CHILD: records.filter(item => item.maxChildScore > 0).sort((a, b) => b.maxChildScore - a.maxChildScore || tie(a, b)),
    MONEY: records.filter(item => item.maxTreasury > 0).sort((a, b) => b.maxTreasury - a.maxTreasury || tie(a, b)),
    CONSORT: records.filter(item => item.maxConsortCount > 0).sort((a, b) => b.maxConsortCount - a.maxConsortCount || tie(a, b)),
    DESCENDANT: records.filter(item => item.maxDescendantCount > 0).sort((a, b) => b.maxDescendantCount - a.maxDescendantCount || tie(a, b)),
    REIGN: records.filter(item => item.years > 0).sort((a, b) => b.years - a.years || tie(a, b))
  };
}
async function getLeaderboard(playerGameId, requestedMode = 'standard', requestedRulesVersion = 1, requestedConsortVersion = 0) {
  if (!configured) return { ok: true, data: [], mine: {} };
  const mode = requestedMode === 'challenge' ? 'challenge' : 'standard';
  const rulesVersion = Number(requestedRulesVersion) === 0 ? 0 : 1;
  const consortVersion = Number(requestedConsortVersion) === 1 ? 1 : 0;
  const snapshot = await getDocs(query(collection(db, 'leaderboards'),
    where('gameMode', '==', mode), where('campaignRulesVersion', '==', rulesVersion),
    where('specialConsortRulesVersion', '==', consortVersion)));
  const records = snapshot.docs.map(item => item.data());
  const rankings = leaderboardRankings(records, mode);
  const unique = new Map();
  Object.values(rankings).flatMap(items => items.slice(0, 20)).forEach(item => unique.set(item.gameId, item));
  const mine = {};
  for (const [key, items] of Object.entries(rankings)) {
    const index = items.findIndex(item => item.gameId === String(playerGameId || ''));
    if (index >= 0) mine[key] = { rank: index + 1, record: publicLeaderboard(items[index]) };
  }
  return { ok: true, data: [...unique.values()].map(publicLeaderboard), mine };
}
async function getLeaderboardAvatar(gameId, mode = 'standard', rulesVersion = 1, consortVersion = 0) {
  const id = `${mode === 'challenge' ? 'challenge' : 'standard'}_${Number(rulesVersion) === 0 ? 0 : 1}_${Number(consortVersion) === 1 ? 1 : 0}_${gameId}`;
  const snapshot = await getDoc(doc(db, 'leaderboards', id));
  if (!snapshot.exists()) return { ok: false, error: '找不到排行榜紀錄' };
  const record = snapshot.data();
  return { ok: true, kind: record.avatarKind || '', value: record.avatarValue || '' };
}
async function importExistingLeaderboardScores(records) {
  let imported = 0;
  for (const record of (Array.isArray(records) ? records : []).slice(0, 200)) {
    try { await submitLeaderboardScore(record); imported += 1; } catch (error) { console.warn('略過無法匯入的舊排行榜紀錄', error); }
  }
  return { ok: true, imported };
}

const api = {
  getCloudPublicConfig: async () => ({ ok: true, oauthReady: configured, maxSlots: 5, provider: 'firebase' }),
  listCloudSaves,
  loadCloudSave,
  saveCloudGame,
  renameCloudSave,
  deleteCloudSave,
  getAnnouncements,
  listAnnouncementAdmin,
  canManageAnnouncements,
  saveAnnouncement,
  deleteAnnouncement,
  submitLeaderboardScore,
  getLeaderboard,
  getLeaderboardAvatar,
  importExistingLeaderboardScores,
  logoutCloudSession: async () => {
    if (!auth) return { ok: true };
    await signOut(auth);
    await signInAnonymously(auth).catch(() => null);
    return { ok: true };
  }
};

type BridgeSuccessHandler = (result: unknown) => void;
type BridgeFailureHandler = (error: Error) => void;

function createRunner(success?: BridgeSuccessHandler, failure?: BridgeFailureHandler) {
  return new Proxy({}, {
    get(_target, property) {
      if (property === 'withSuccessHandler') return handler => createRunner(handler, failure);
      if (property === 'withFailureHandler') return handler => createRunner(success, handler);
      return (...args) => {
        const method = api[property];
        if (!method) {
          failure?.(new Error(`不支援的 Firebase 方法：${String(property)}`));
          return;
        }
        Promise.resolve().then(() => method(...args)).then(result => success?.(result)).catch(error => {
          if (error?.conflict) {
            success?.({ ok: false, conflict: true, error: error.message || 'CONFLICT' });
            return;
          }
          failure?.(error);
        });
      };
    }
  });
}

export function installFirebaseBridge() {
  globalThis.qingFirebase = { configured, loginWithGoogle };
  globalThis.google = { script: { run: createRunner() } };
}
