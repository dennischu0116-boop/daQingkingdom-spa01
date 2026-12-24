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
function saveSummary(game, payload = null) {
  const progress = payload?.progressSummary && typeof payload.progressSummary === 'object' ? payload.progressSummary : {};
  // 舊版存檔沒有進度摘要；從完整存檔補出清單所需資料，不改寫原存檔。
  const campaign = Number(game.campaignVersion) === 1;
  const domesticTotal = campaign ? 25 : 10;
  const domesticCleared = campaign
    ? (Object.values(game.campaignProgress || {}) as any[]).reduce((sum, entry) => sum +
      (Array.isArray(entry?.cleared) ? entry.cleared.length : 0), 0)
    : new Set(Array.isArray(game.conqueredEnemies) ? game.conqueredEnemies : []).size;
  const expeditionCountries = (Object.values(game.expedition?.A?.countries || {}) as any[])
    .filter(entry => entry?.completionClaimed).length;
  const value = (field, fallback, max = Number.MAX_SAFE_INTEGER) =>
    safeNumber(progress[field] ?? fallback, max);
  return {
    eraName: cleanText(game.eraName, 40),
    year: safeNumber(game.year, 100000),
    gameId: cleanText(game.gameId, 120),
    dynastyId: dynastyId(game),
    emperorName: cleanText(game.playerName, 80),
    treasury: safeNumber(game.treasury, 1e15),
    contentSavedAt: safeNumber(payload?.savedAt),
    dynastyYear: Math.max(1, value('dynastyYear', game.dynastyYear || game.year, 1_000_000)),
    army: value('army', game.army, 1_000_000_000),
    provinceCount: value('provinceCount', Array.isArray(game.provinces) ? game.provinces.length : 0, 1000),
    domesticCleared: value('domesticCleared', domesticCleared, domesticTotal),
    domesticTotal: value('domesticTotal', domesticTotal, 25),
    expeditionCountries: value('expeditionCountries', expeditionCountries, 10),
    expeditionCountryTotal: value('expeditionCountryTotal', 10, 10),
    endlessHighest: value('endlessHighest', game.expedition?.B?.highestCleared),
    ministerCount: Array.isArray(game.ministers) ? game.ministers.length : 0,
    consortCount: Array.isArray(game.consorts) ? game.consorts.length : 0,
    descendantCount: Array.isArray(game.childrenList) ? game.childrenList.length : 0,
    unified: Boolean(game.gameWon || game.unificationGameId),
    campaignRulesVersion: Number(game.campaignVersion) === 1 ? 1 : 0,
    regionalWarVersion: safeNumber(game.regionalWarVersion, 10),
    gameVersion: cleanText(game.appVersion || game.version, 20, 'v1.7.10')
  };
}
function publicSlot(data, decodedPayload = null) {
  const { payload, payloadCompressed, payloadEncoding, ownerUid, ...slot } = data;
  return decodedPayload && (slot.contentSavedAt == null || slot.domesticTotal == null)
    ? { ...saveSummary(decodedPayload.gameState, decodedPayload), ...slot } : slot;
}

async function listCloudSaves() {
  const user = await currentUser({ googleRequired: true });
  const snapshot = await getDocs(collection(db, 'users', user.uid, 'saves'));
  const slots = await Promise.all(snapshot.docs.map(async item => {
    const data = item.data();
    if (data.contentSavedAt != null && data.domesticTotal != null) return publicSlot(data);
    try { return publicSlot(data, await decodePayload(data)); }
    catch { return publicSlot(data); }
  }));
  slots.sort((a, b) => a.slot - b.slot);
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
  const payload = await decodePayload(data);
  return { ok: true, userId: user.uid, ...publicSlot(data, payload), payload, serverNow: Date.now() };
}
async function saveCloudGame(_token, slot, name, payload, expectedRevision, expectedGameId, expectedIdentity, creationId, replaceExisting) {
  const user = await currentUser({ googleRequired: true });
  const game = requirePayload(payload);
  const summary = saveSummary(game, payload);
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

const dynastyMetrics = ['UNITY', 'TREASURY', 'MINISTER', 'CHILD', 'REIGN', 'FOREIGN', 'ENDLESS', 'MERIT', 'CHALLENGE'];
const dynastyPeak = (value, max = Number.MAX_SAFE_INTEGER) => {
  const item = value && typeof value === 'object' ? value : {};
  return {
    ...item,
    value: safeNumber(item.value, max),
    at: safeNumber(item.at),
    name: cleanText(item.name, 40),
    emperorName: cleanText(item.emperorName, 40),
    gameId: cleanText(item.gameId, 120),
    emperorGameId: cleanText(item.emperorGameId, 120),
    year: safeNumber(item.year, 1_000_000)
  };
};
const newerPeak = (left, right) => {
  if (Number(right?.value) > Number(left?.value)) return right;
  if (Number(left?.value) > Number(right?.value)) return left;
  if (Number(right?.at) && (!Number(left?.at) || Number(right.at) < Number(left.at))) return right;
  return left;
};
function dynastyChallengeResult(record) {
  if (record.mode !== 'challenge') return { score: 0, base: 0, multiplier: 1, at: 0 };
  const raw = record.challenge || {};
  const totalStages = Number(raw.totalStages) === 25 ? 25 : 10;
  const progress = Math.min(totalStages, safeNumber(raw.progress, totalStages));
  const treasury = safeNumber(record.treasury?.value, 1e15);
  const progressScore = progress / totalStages * 100;
  const survival = Math.min(record.dynastyYears, 10) * 2 + Math.min(Math.max(record.dynastyYears - 10, 0), 20);
  const treasuryScore = treasury <= 1000 ? 0 : Math.min(15, Math.log(treasury / 1000) / Math.log(20) * 15);
  const populationScore = Math.max(0, Math.min(15, (safeNumber(raw.population) - 3000) / 3000 * 15));
  const armyScore = Math.max(0, Math.min(15, (safeNumber(raw.army) - 50) / 250 * 15));
  const governanceScore = Math.max(0, (Math.min(100, safeNumber(raw.stability)) - 70) / 30 * 10) +
    Math.min(17, safeNumber(raw.tech)) / 17 * 5;
  const foreignScore = Math.min(100, (record.foreign?.countries || []).length * 10);
  const base = Math.min(320, Math.round((progressScore + survival + treasuryScore + populationScore +
    armyScore + governanceScore + (record.firstUnification?.value ? 20 : 0) + foreignScore) * 10) / 10);
  const multiplier = 1 + safeNumber(record.challengePoints, 27) / 27;
  return { score: Math.min(640, Math.round(base * multiplier)), base, multiplier, at: Date.now() };
}
function normalizeDynastyLeaderboard(input, uid) {
  const raw = JSON.parse(JSON.stringify(input || {}));
  // 排行核對密鑰只用於比對 Firestore 私有回執，不可寫入公開排行榜。
  delete raw.rankProof;
  const dynastyId = cleanText(raw.dynastyId, 120);
  const gameId = cleanText(raw.gameId, 120);
  if (!/^dynasty_[A-Za-z0-9_-]{3,112}$/.test(dynastyId) || !/^run_[A-Za-z0-9_-]{1,80}$/.test(gameId)) {
    throw new Error('王朝或皇帝編號格式錯誤');
  }
  const mode = raw.mode === 'challenge' ? 'challenge' : 'standard';
  const foreignCountries = [...new Set((Array.isArray(raw.foreign?.countries) ? raw.foreign.countries : [])
    .map(value => cleanText(value, 60)).filter(Boolean))].slice(0, 30);
  const foreignStages = [...new Set((Array.isArray(raw.foreign?.stages) ? raw.foreign.stages : [])
    .map(value => cleanText(value, 90)).filter(Boolean))].slice(0, 400);
  const merit = {
    A: safeNumber(raw.merit?.A, 1e12),
    B: safeNumber(raw.merit?.B, 1e12),
    C: safeNumber(raw.merit?.C, 1e12),
    legacyUnsplit: safeNumber(raw.merit?.legacyUnsplit, 1e12),
    at: safeNumber(raw.merit?.at),
    total: 0
  };
  merit.total = Math.max(merit.A + merit.B + merit.C, merit.legacyUnsplit);
  const avatarKind = ['builtin', 'royal', 'custom'].includes(raw.avatarKind) ? raw.avatarKind : '';
  const record = {
    ...raw,
    authorUid: uid,
    version: 1,
    dynastyId,
    gameId,
    mode,
    dynastyName: cleanText(raw.dynastyName, 40, '大清帝國'),
    emperorName: cleanText(raw.emperorName, 40, '無名氏'),
    eraName: cleanText(raw.eraName, 30),
    emperorNames: [...new Set((Array.isArray(raw.emperorNames) ? raw.emperorNames : [])
      .map(value => cleanText(value, 40)).filter(Boolean))].slice(-100),
    dynastyYears: safeNumber(raw.dynastyYears, 1_000_000),
    challengePoints: mode === 'challenge' ? safeNumber(raw.challengePoints, 27) : 0,
    firstUnification: raw.firstUnification ? dynastyPeak(raw.firstUnification, 1_000_000) : null,
    treasury: dynastyPeak(raw.treasury, 1e15),
    minister: dynastyPeak(raw.minister, Number.MAX_SAFE_INTEGER - 1),
    child: dynastyPeak(raw.child, Number.MAX_SAFE_INTEGER - 1),
    reign: dynastyPeak(raw.reign, 1_000_000),
    endless: dynastyPeak(raw.endless, Number.MAX_SAFE_INTEGER - 2),
    foreign: { countries: foreignCountries, stages: foreignStages, at: safeNumber(raw.foreign?.at) },
    merit,
    challenge: mode === 'challenge' ? {
      totalStages: Number(raw.challenge?.totalStages) === 25 ? 25 : 10,
      progress: safeNumber(raw.challenge?.progress, 25),
      population: safeNumber(raw.challenge?.population, 1e12),
      army: safeNumber(raw.challenge?.army, 1e12),
      stability: safeNumber(raw.challenge?.stability, 100),
      tech: safeNumber(raw.challenge?.tech, 17)
    } : {},
    avatarKind,
    avatarValue: cleanText(raw.avatarValue, 18000),
    snapshotAt: safeNumber(raw.snapshotAt),
    updatedAt: Date.now()
  };
  record.challengeResult = dynastyChallengeResult(record);
  return record;
}

const rankedAttemptWord = value => {
  let hash = 2166136261;
  for (const character of String(value)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
};
async function rankedAttemptHash(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
const historicalRankError = message => Object.assign(new Error(message), { historical: true });
async function syncRankedAttempts(dynastyId, secret, seed, receipts) {
  const user = await currentUser();
  const id = cleanText(dynastyId, 120);
  const secretText = String(secret || '');
  const seedText = String(seed || '');
  if (!/^dynasty_[A-Za-z0-9_-]{3,112}$/.test(id) || !/^[a-f0-9]{64,128}$/.test(secretText) ||
    !/^[a-f0-9]{64}$/.test(seedText) || !Array.isArray(receipts) || !receipts.length || receipts.length > 32) {
    throw new Error('挑戰紀錄格式不正確。');
  }
  const verified = receipts.map((item, index) => {
    const sequence = Number(item?.sequence);
    const attempt = Number(item?.attempt);
    const rollCount = Number(item?.rollCount);
    const key = cleanText(item?.key, 180);
    const deploymentHash = String(item?.deploymentHash || '');
    if (!Number.isInteger(sequence) || sequence < 1 || sequence > 10_000_000 ||
      !Number.isInteger(attempt) || attempt < 0 || attempt > 10_000_000 ||
      !Number.isInteger(rollCount) || rollCount < 1 || rollCount > 64 || !key ||
      !/^[a-f0-9]{1,8}$/.test(deploymentHash) ||
      (index > 0 && sequence !== Number(receipts[index - 1]?.sequence) + 1)) {
      throw new Error('挑戰序號不連續。');
    }
    const rolls = Array.from({ length: rollCount }, (_unused, draw) =>
      rankedAttemptWord(`${seedText}|${key}|${attempt}|${draw}`) / 4294967296);
    const digest = rankedAttemptWord(`${seedText}|${key}|${attempt}|${rolls.join(',')}|${deploymentHash}`).toString(16);
    if (String(item?.digest || '') !== digest) throw new Error('挑戰抽選資料不符。');
    return { sequence, digest };
  });
  const secretHash = await rankedAttemptHash(secretText);
  const seedHash = await rankedAttemptHash(seedText);
  const target = doc(db, 'rankedAttempts', id);
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(target);
    const old = snapshot.exists() ? snapshot.data() : null;
    if (old && (old.authorUid !== user.uid || old.secretHash !== secretHash || old.seedHash !== seedHash)) {
      throw historicalRankError('這份進度使用不同的王朝挑戰識別。');
    }
    const baseline = Number(old?.sequence || 0);
    const overlap = verified.find(item => item.sequence === baseline);
    if (verified[0].sequence <= baseline && (!overlap || overlap.digest !== old.lastDigest)) {
      throw historicalRankError('這份進度早於已記錄的挑戰。');
    }
    const firstNew = verified.find(item => item.sequence > baseline);
    if (firstNew && firstNew.sequence !== baseline + 1) {
      throw historicalRankError('挑戰紀錄出現缺口。');
    }
    if (!firstNew) return { ok: true, sequence: baseline, reused: true };
    const last = verified[verified.length - 1];
    transaction.set(target, {
      authorUid: user.uid,
      dynastyId: id,
      secretHash,
      seedHash,
      sequence: last.sequence,
      lastDigest: last.digest,
      updatedAt: Date.now()
    });
    return { ok: true, sequence: last.sequence };
  });
}
async function verifyDynastyRankProof(input, uid) {
  const proof = input?.rankProof;
  if (!proof) return;
  if (proof.eligible === false || proof.version !== 2 || (Array.isArray(proof.pending) && proof.pending.length)) {
    throw historicalRankError('此存檔的王朝挑戰紀錄尚未完成核對。');
  }
  const dynastyId = cleanText(input?.dynastyId, 120);
  const snapshot = await getDoc(doc(db, 'rankedAttempts', dynastyId));
  if (!snapshot.exists()) {
    if (Number(proof.sequence || 0) === 0) return;
    throw historicalRankError('缺少此王朝的原始挑戰紀錄。');
  }
  const record = snapshot.data();
  const secretHash = await rankedAttemptHash(proof.secret || '');
  const seedHash = await rankedAttemptHash(proof.seed || '');
  if (record.authorUid !== uid || record.secretHash !== secretHash || record.seedHash !== seedHash ||
    Number(record.sequence) !== Number(proof.sequence)) {
    throw historicalRankError('此存檔與王朝挑戰紀錄不符。');
  }
}
function mergeDynastyLeaderboard(old, incoming) {
  if (old.authorUid !== incoming.authorUid) throw new Error('這個王朝編號已由其他帳號使用');
  if (old.mode !== incoming.mode) throw new Error('同一王朝的遊戲模式不一致');
  const latest = incoming.dynastyYears > old.dynastyYears ||
    (incoming.dynastyYears === old.dynastyYears && incoming.snapshotAt >= Number(old.snapshotAt || 0)) ? incoming : old;
  const countries = [...new Set([...(old.foreign?.countries || []), ...(incoming.foreign?.countries || [])])];
  const stages = [...new Set([...(old.foreign?.stages || []), ...(incoming.foreign?.stages || [])])];
  const merit = {
    A: Math.max(Number(old.merit?.A || 0), incoming.merit.A),
    B: Math.max(Number(old.merit?.B || 0), incoming.merit.B),
    C: Math.max(Number(old.merit?.C || 0), incoming.merit.C),
    legacyUnsplit: Math.max(Number(old.merit?.legacyUnsplit || 0), incoming.merit.legacyUnsplit),
    at: incoming.merit.total > Number(old.merit?.total || 0) ? incoming.merit.at : Number(old.merit?.at || 0),
    total: 0
  };
  merit.total = Math.max(merit.A + merit.B + merit.C, merit.legacyUnsplit);
  const firstCandidates = [old.firstUnification, incoming.firstUnification].filter(item => Number(item?.value) > 0);
  const merged = {
    ...latest,
    authorUid: old.authorUid,
    dynastyYears: Math.max(Number(old.dynastyYears || 0), incoming.dynastyYears),
    emperorNames: [...new Set([...(old.emperorNames || []), ...(incoming.emperorNames || [])])].slice(-100),
    firstUnification: firstCandidates.sort((a, b) => Number(a.value) - Number(b.value))[0] || null,
    treasury: newerPeak(old.treasury, incoming.treasury),
    minister: newerPeak(old.minister, incoming.minister),
    child: newerPeak(old.child, incoming.child),
    reign: newerPeak(old.reign, incoming.reign),
    endless: newerPeak(old.endless, incoming.endless),
    foreign: { countries, stages, at: stages.length > (old.foreign?.stages || []).length ? incoming.foreign.at : old.foreign?.at || 0 },
    merit,
    challenge: old.mode === 'challenge' ? {
      totalStages: latest.challenge.totalStages,
      progress: Math.max(Number(old.challenge?.progress || 0), incoming.challenge.progress),
      population: Math.max(Number(old.challenge?.population || 0), incoming.challenge.population),
      army: Math.max(Number(old.challenge?.army || 0), incoming.challenge.army),
      stability: Math.max(Number(old.challenge?.stability || 0), incoming.challenge.stability),
      tech: Math.max(Number(old.challenge?.tech || 0), incoming.challenge.tech)
    } : {},
    updatedAt: Date.now()
  };
  merged.challengeResult = dynastyChallengeResult(merged);
  return merged;
}
async function submitDynastyLeaderboardScore(input) {
  const user = await currentUser();
  await verifyDynastyRankProof(input, user.uid);
  const incoming = normalizeDynastyLeaderboard(input, user.uid);
  const target = doc(db, 'dynastyLeaderboards', incoming.dynastyId);
  let updated = false;
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(target);
    const record = snapshot.exists() ? mergeDynastyLeaderboard(snapshot.data(), incoming) : incoming;
    updated = !snapshot.exists() || JSON.stringify(snapshot.data()) !== JSON.stringify(record);
    transaction.set(target, record);
  });
  return { ok: true, updated };
}
function dynastyMetricValue(record, metric) {
  if (metric === 'UNITY') return Number(record.firstUnification?.value || 0);
  if (metric === 'TREASURY') return Number(record.treasury?.value || 0);
  if (metric === 'MINISTER') return Number(record.minister?.value || 0);
  if (metric === 'CHILD') return Number(record.child?.value || 0);
  if (metric === 'REIGN') return Number(record.reign?.value || 0);
  if (metric === 'FOREIGN') return Number(record.foreign?.countries?.length || 0);
  if (metric === 'ENDLESS') return Number(record.endless?.value || 0);
  if (metric === 'MERIT') return Number(record.merit?.total || 0);
  return Number(record.challengeResult?.score || 0);
}
function dynastyMetricAt(record, metric) {
  const source = { UNITY: record.firstUnification, TREASURY: record.treasury, MINISTER: record.minister,
    CHILD: record.child, REIGN: record.reign, FOREIGN: record.foreign, ENDLESS: record.endless,
    MERIT: record.merit, CHALLENGE: record.challengeResult }[metric];
  return Number(source?.at || Number.MAX_SAFE_INTEGER);
}
function publicDynastyLeaderboard(record) {
  const { authorUid, avatarValue, ...result } = record;
  return { ...result, avatarValue: record.avatarKind === 'custom' ? '' : avatarValue,
    hasCustomAvatar: record.avatarKind === 'custom' };
}
async function getDynastyLeaderboard(mode, metric, search, dynastyId) {
  if (!configured) return { ok: true, data: [], mine: null, total: 0, updatedAt: 0 };
  const selectedMode = mode === 'challenge' ? 'challenge' : 'standard';
  const selectedMetric = dynastyMetrics.includes(metric) ? metric : 'UNITY';
  if (selectedMetric === 'CHALLENGE' && selectedMode !== 'challenge') {
    return { ok: false, error: '此榜僅限挑戰模式', data: [], mine: null };
  }
  const snapshot = await getDocs(collection(db, 'dynastyLeaderboards'));
  const all = snapshot.docs.map(item => item.data()).filter(item => item.mode === selectedMode &&
    (dynastyMetricValue(item, selectedMetric) > 0 || selectedMetric === 'FOREIGN' && item.foreign?.stages?.length));
  all.sort((left, right) => {
    const difference = dynastyMetricValue(left, selectedMetric) - dynastyMetricValue(right, selectedMetric);
    if (difference) return selectedMetric === 'UNITY' ? difference : -difference;
    if (selectedMetric === 'FOREIGN') {
      const stages = Number(right.foreign?.stages?.length || 0) - Number(left.foreign?.stages?.length || 0);
      if (stages) return stages;
    }
    return dynastyMetricAt(left, selectedMetric) - dynastyMetricAt(right, selectedMetric) ||
      String(left.dynastyId).localeCompare(String(right.dynastyId));
  });
  const ranked = all.map((record, index) => ({ rank: index + 1, record: publicDynastyLeaderboard(record) }));
  const needle = cleanText(search, 80).toLocaleLowerCase();
  const matches = needle ? ranked.filter(item => [item.record.dynastyName, item.record.emperorName,
    item.record.eraName, ...(item.record.emperorNames || [])].some(value =>
    String(value || '').toLocaleLowerCase().includes(needle))).slice(0, 50) : ranked.slice(0, 20);
  const mine = ranked.find(item => item.record.dynastyId === String(dynastyId || '')) || null;
  const updatedAt = all.reduce((latest, item) => Math.max(latest, Number(item.updatedAt || 0)), 0);
  return { ok: true, data: matches, mine, total: ranked.length, updatedAt };
}
async function getDynastyLeaderboardAvatar(dynastyId) {
  const id = cleanText(dynastyId, 120);
  const snapshot = await getDoc(doc(db, 'dynastyLeaderboards', id));
  if (!snapshot.exists()) return { ok: false, error: '找不到王朝紀錄' };
  const record = snapshot.data();
  return { ok: true, kind: record.avatarKind || '', value: record.avatarValue || '' };
}
const expeditionDifficulty = points => points >= 17 ? '絕境' : points >= 10 ? '地獄' : points >= 5 ? '嚴苛' : '艱難';
async function getExpeditionLeaderboard(gameMode, requestedRulesVersion, playerGameId, requestedDifficulty, metric) {
  const mode = gameMode === 'challenge' ? 'challenge' : 'standard';
  const version = Number(requestedRulesVersion);
  if (version !== 2) return { ok: true, data: [], mine: null };
  const difficulty = mode === 'standard' ? '一般' : String(requestedDifficulty || '艱難');
  const snapshot = await getDocs(collection(db, 'dynastyLeaderboards'));
  const meritRanking = metric === 'merit';
  const records = snapshot.docs.map(item => item.data()).filter(item => item.mode === mode).map(item => ({
    gameId: item.gameId,
    dynastyId: item.dynastyId,
    name: item.emperorName,
    eraName: item.eraName,
    gameMode: item.mode,
    difficulty: item.mode === 'challenge' ? expeditionDifficulty(Number(item.challengePoints || 0)) : '一般',
    rulesVersion: 2,
    highestCleared: Number(item.endless?.value || 0),
    merit: Number(item.merit?.B || 0),
    totalMerit: Number(item.merit?.total || 0),
    wins: Number(item.endless?.value || 0),
    challengePoints: Number(item.challengePoints || 0),
    timestamp: Number(item.updatedAt || 0)
  })).filter(item => item.difficulty === difficulty && (meritRanking ? item.totalMerit > 0 : item.highestCleared > 0));
  records.sort((left, right) => meritRanking ? right.totalMerit - left.totalMerit ||
    right.highestCleared - left.highestCleared || left.timestamp - right.timestamp :
    right.highestCleared - left.highestCleared || right.merit - left.merit || left.timestamp - right.timestamp);
  const position = records.findIndex(item => item.gameId === String(playerGameId || ''));
  return { ok: true, data: records.slice(0, 20), mine: position >= 0 ? { rank: position + 1, record: records[position] } : null };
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
  submitDynastyLeaderboardScore,
  getDynastyLeaderboard,
  getDynastyLeaderboardAvatar,
  getExpeditionLeaderboard,
  syncRankedAttempts,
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
