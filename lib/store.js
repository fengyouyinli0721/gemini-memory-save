/**
 * dsh-gemini-memory —— 多记忆库隔离存储、单会话强制锁定与快照备份引擎
 *
 * 核心隔离机制（强制防污染）：
 *   1. 多套完全独立的记忆库（Vault）：
 *        - daily    : 日常聊天（温暖陪伴、生活点滴、喜好与心情）
 *        - roleplay : 角色扮演（专属人设、世界观、暗号与剧情桥段）
 *        - coding   : 编程伙伴（技术栈、代码风格、工程规范与在研项目）
 *        - custom   : 用户自由新建或克隆的任意独立记忆库
 *        - __none__ : 纯净无记忆模式（零注入、零召回、零提炼）
 *   2. 物理存储隔离：每个记忆库独立存放在 `vaults/<vaultId>/memories.json` 与 `activity.json`，
 *      互不共享内存数组，互不交叉检索。
 *   3. 单会话单库强制锁（`session-bindings.json`）：
 *        - 每个 sessionId 至多绑定一个记忆库；
 *        - 一旦该会话产生首次原生 Gemini 交互（或用户主动锁定），即永久硬锁定（locked=true），
 *          后端强制拒绝中途切换记忆库，彻底杜绝跨记忆库污染；
 *        - 切换默认库或在面板浏览其他库，绝不影响已锁定会话的注入与后台提炼目标。
 *   4. 快照备份与恢复（`backups/<backupId>.json`）：
 *        - 支持单库快照、全库完整快照、一键回滚恢复（恢复前自动留底防误操作）、
 *          合并恢复以及恢复为全新独立记忆库。
 */
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_FILTER_PREFS, getRouteFamily, normalizeStringList } from './filter.js';

export const NONE_VAULT_ID = '__none__';

export const MEMORY_CATEGORIES = Object.freeze({
  identity: { id: 'identity', label: '称呼与身份', shortLabel: '身份', halfLifeDays: 3650, order: 1 },
  promise: { id: 'promise', label: '约定与默契', shortLabel: '约定', halfLifeDays: 1800, order: 2 },
  preference: { id: 'preference', label: '喜好与雷区', shortLabel: '喜好', halfLifeDays: 720, order: 3 },
  emotion: { id: 'emotion', label: '情绪与近况', shortLabel: '情绪', halfLifeDays: 21, order: 4 },
  moment: { id: 'moment', label: '共同经历与小梗', shortLabel: '经历', halfLifeDays: 365, order: 5 },
  life: { id: 'life', label: '生活日常', shortLabel: '日常', halfLifeDays: 90, order: 6 },
});

export const VAULT_CATEGORY_LABELS = Object.freeze({
  daily: {
    identity: { label: '称呼与身份', shortLabel: '身份' },
    promise: { label: '约定与默契', shortLabel: '约定' },
    preference: { label: '喜好与雷区', shortLabel: '喜好' },
    emotion: { label: '情绪与近况', shortLabel: '情绪' },
    moment: { label: '共同经历与小梗', shortLabel: '经历' },
    life: { label: '生活日常', shortLabel: '日常' },
  },
  roleplay: {
    identity: { label: '角色与人设', shortLabel: '人设' },
    promise: { label: '羁绊与暗号', shortLabel: '羁绊' },
    preference: { label: '互动偏好与雷区', shortLabel: '偏好' },
    emotion: { label: '情感状态', shortLabel: '情感' },
    moment: { label: '剧情与名场面', shortLabel: '剧情' },
    life: { label: '世界观与细节', shortLabel: '设定' },
  },
  coding: {
    identity: { label: '开发背景', shortLabel: '背景' },
    promise: { label: '协作规范', shortLabel: '规范' },
    preference: { label: '技术栈与代码风格', shortLabel: '偏好' },
    emotion: { label: '工作节奏与状态', shortLabel: '状态' },
    moment: { label: '踩坑与经验', shortLabel: '经验' },
    life: { label: '在研项目与环境', shortLabel: '项目' },
  },
  custom: {
    identity: { label: '核心身份', shortLabel: '身份' },
    promise: { label: '规则与约定', shortLabel: '约定' },
    preference: { label: '偏好与习惯', shortLabel: '偏好' },
    emotion: { label: '状态与情感', shortLabel: '状态' },
    moment: { label: '重要事件', shortLabel: '事件' },
    life: { label: '背景与日常', shortLabel: '日常' },
  },
});

export const BUILTIN_VAULTS = Object.freeze([
  {
    id: 'daily',
    name: '日常聊天',
    kind: 'daily',
    icon: '💬',
    color: '#8b5cf6',
    description: '温暖自然的日常陪伴记忆，记录称呼、喜好、心情与生活点滴。',
    companionStyle: 'warm',
    systemHint: '',
    extractHint: '',
    builtin: true,
  },
  {
    id: 'roleplay',
    name: '角色扮演',
    kind: 'roleplay',
    icon: '🎭',
    color: '#ec4899',
    description: '完全独立的角色人设、世界观、专属暗号与剧情记忆，绝不混入日常或编程会话。',
    companionStyle: 'playful',
    systemHint: '',
    extractHint: '',
    builtin: true,
  },
  {
    id: 'coding',
    name: '编程伙伴',
    kind: 'coding',
    icon: '💻',
    color: '#0ea5e9',
    description: '专注技术栈偏好、代码风格、协作规范、项目背景与踩坑经验，保持专业务实。',
    companionStyle: 'gentle',
    systemHint: '',
    extractHint: '',
    builtin: true,
  },
  {
    id: 'gpt',
    name: 'GPT 专属记忆',
    kind: 'gpt',
    icon: '🤖',
    color: '#10a37f',
    description: '仅供 GPT 模型会话使用的独立记忆库，与 Gemini 及其他模型记忆隔离。',
    companionStyle: 'gentle',
    systemHint: '',
    extractHint: '',
    builtin: true,
  },
]);

export const VALID_CATEGORIES = Object.keys(MEMORY_CATEGORIES);
export const VALID_VAULT_KINDS = Object.freeze(['daily', 'roleplay', 'coding', 'gpt', 'custom']);
export const VALID_EMOTIONS = Object.freeze([
  'warm',
  'happy',
  'tender',
  'playful',
  'vulnerable',
  'neutral',
]);

export const DEFAULT_PREFS = Object.freeze({
  enabled: true,
  autoInject: true,
  autoExtract: true,
  skipSubagents: DEFAULT_FILTER_PREFS.skipSubagents,
  excludeChatProxy: DEFAULT_FILTER_PREFS.excludeChatProxy,
  excludeProviders: [...DEFAULT_FILTER_PREFS.excludeProviders],
  includeProviders: [...DEFAULT_FILTER_PREFS.includeProviders],
  modelPatterns: [...DEFAULT_FILTER_PREFS.modelPatterns],
  modelDefaultsVersion: 2,
  defaultVaultId: 'daily',
  sessionBindMode: 'auto-default', // 'auto-default' | 'strict-manual'
  strictSessionLock: true,
  maxPinnedInSystem: 8,
  maxRecallItems: 6,
  maxRecallChars: 900,
  reinjectEveryTurns: 4,
  minTurnsBetweenExtracts: 1,
  ebbinghausEnabled: true,
  ebbinghausThreshold: 0.15, // 保持率低于 15% 时自动移入已遗忘回收站
  ebbinghausProtectPinned: true, // 置顶核心记忆永久免疫自动淘汰
  ebbinghausDecayScale: 1.0, // 遗忘速度倍率（<1 更易淡忘，>1 更长情）
  extractorMode: 'auto', // 'endpoint' | 'auto' | 'custom' | 'heuristic'
  extractorProvider: '',
  extractorModel: '',
  extractorBaseURLs: [],
  extractorTimeoutMs: 25000,
  extractorMaxTokens: 1024,
  companionStyle: 'warm',
});

const EBBINGHAUS_BASE_STABILITY_DAYS = Object.freeze({
  emotion: 14,
  life: 45,
  moment: 120,
  preference: 180,
  promise: 365,
  identity: 730,
});

const IMPORTANCE_STABILITY_FACTOR = Object.freeze({
  1: 0.45,
  2: 0.7,
  3: 1.0,
  4: 1.45,
  5: 2.2,
});

/**
 * 艾宾浩斯遗忘曲线保持率计算：R = exp(-Δt / S)
 *   - S（记忆牢固度，天）= 分类基础牢固度 × 重要度权重 × 间隔重复复习增益 × 用户遗忘速度倍率
 *   - 每次被召回（recallCount + 1）都会拉长 S 并重置 Δt = 0（间隔重复强化效应）
 *   - 置顶（pinned）记忆默认永久免疫自动淘汰
 *
 * @param {object} memory
 * @param {number} [now]
 * @param {object} [prefs]
 */
export function computeMemoryRetention(memory, now = Date.now(), prefs = {}) {
  const protectPinned = prefs.ebbinghausProtectPinned !== false;
  const threshold = typeof prefs.ebbinghausThreshold === 'number'
    ? Math.max(0.05, Math.min(0.5, prefs.ebbinghausThreshold))
    : 0.15;
  const decayScale = typeof prefs.ebbinghausDecayScale === 'number'
    ? Math.max(0.2, Math.min(5, prefs.ebbinghausDecayScale))
    : 1.0;

  if (memory?.pinned && protectPinned) {
    return {
      retention: 1,
      retentionPct: 100,
      stabilityDays: null,
      elapsedDays: 0,
      daysUntilForget: null,
      protected: true,
      shouldForget: false,
    };
  }

  const baseDays = EBBINGHAUS_BASE_STABILITY_DAYS[memory?.category] ?? 60;
  const imp = Math.max(1, Math.min(5, Math.round(Number(memory?.importance) || 3)));
  const impFactor = IMPORTANCE_STABILITY_FACTOR[imp] ?? 1.0;
  const recalls = Math.max(0, Number(memory?.recallCount) || 0);
  // 间隔重复强化：被想起来的次数越多，衰减越慢
  const spacingFactor = 1 + 0.65 * Math.log2(1 + recalls);
  const stabilityDays = Math.max(1, baseDays * impFactor * spacingFactor * decayScale);

  const lastTouchedAt = Math.max(
    Number.isFinite(memory?.lastRecalledAt) ? memory.lastRecalledAt : 0,
    Number.isFinite(memory?.updatedAt) ? memory.updatedAt : 0,
    Number.isFinite(memory?.createdAt) ? memory.createdAt : 0
  );
  const elapsedDays = lastTouchedAt > 0 ? Math.max(0, (now - lastTouchedAt) / 86_400_000) : 0;
  const retention = Math.exp(-elapsedDays / stabilityDays);
  const forgetHorizonDays = -stabilityDays * Math.log(threshold);
  const daysUntilForget = Math.max(0, forgetHorizonDays - elapsedDays);

  return {
    retention: Number(retention.toFixed(4)),
    retentionPct: Math.round(retention * 100),
    stabilityDays: Math.round(stabilityDays),
    elapsedDays: Number(elapsedDays.toFixed(1)),
    daysUntilForget: Number(daysUntilForget.toFixed(1)),
    protected: false,
    shouldForget: retention < threshold,
  };
}

const MAX_CONTENT_CHARS = 240;
const MAX_TAGS = 8;
const MAX_ACTIVITY_ITEMS = 80;
const MAX_BACKUPS = 60;
const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const ASCII_WORD_RE = /[a-z0-9][a-z0-9_+-]{1,}/gi;

const STOP_WORDS = new Set([
  '的', '了', '呢', '吗', '吧', '啊', '呀', '哦', '嗯', '哈', '嘿',
  '我', '你', '他', '她', '它', '们', '这', '那', '就', '都', '也',
  '还', '很', '太', '真', '好', '是', '在', '有', '和', '与', '跟',
  '一个', '一下', '一些', '什么', '怎么', '为什么', '可以', '能够', '今天', '现在',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'just', 'about',
]);

function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 6)}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, filePath);
}

function safeReadJson(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function tokenizeText(text) {
  const tokens = new Set();
  if (typeof text !== 'string' || !text.trim()) return tokens;
  const cleaned = text.trim().toLowerCase();

  const asciiMatches = cleaned.match(ASCII_WORD_RE);
  if (asciiMatches) {
    for (const w of asciiMatches) {
      if (!STOP_WORDS.has(w)) tokens.add(w);
    }
  }

  let buf = '';
  const flush = () => {
    if (!buf) return;
    if (buf.length === 1) {
      if (!STOP_WORDS.has(buf)) tokens.add(buf);
    } else {
      for (let i = 0; i < buf.length - 1; i += 1) {
        const bg = buf.slice(i, i + 2);
        if (!STOP_WORDS.has(bg)) tokens.add(bg);
      }
      if (buf.length <= 4 && !STOP_WORDS.has(buf)) {
        tokens.add(buf);
      }
    }
    buf = '';
  };

  for (const ch of cleaned) {
    if (CJK_RE.test(ch)) buf += ch;
    else flush();
  }
  flush();
  return tokens;
}

export function textSimilarity(a, b) {
  const normA = String(a || '').trim().toLowerCase().replace(/\s+/g, '');
  const normB = String(b || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.includes(normB) || normB.includes(normA)) {
    const ratio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
    if (ratio >= 0.68) return Math.max(0.82, ratio);
  }
  const setA = tokenizeText(normA);
  const setB = tokenizeText(normB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeCategory(category) {
  if (typeof category === 'string') {
    const key = category.trim().toLowerCase();
    if (key in MEMORY_CATEGORIES) return key;
    if (key.includes('身份') || key.includes('称呼') || key.includes('人设') || key.includes('背景') || key === 'profile') return 'identity';
    if (key.includes('约定') || key.includes('关系') || key.includes('羁绊') || key.includes('规范') || key === 'bond') return 'promise';
    if (key.includes('喜') || key.includes('偏好') || key.includes('雷区') || key.includes('技术栈') || key === 'like') return 'preference';
    if (key.includes('情') || key.includes('心情') || key.includes('状态') || key === 'mood' || key === 'state') return 'emotion';
    if (key.includes('经历') || key.includes('梗') || key.includes('剧情') || key.includes('踩坑') || key === 'event') return 'moment';
  }
  return 'life';
}

function normalizeEmotion(tone) {
  if (typeof tone === 'string' && VALID_EMOTIONS.includes(tone.trim().toLowerCase())) {
    return tone.trim().toLowerCase();
  }
  return 'warm';
}

function normalizeVaultKind(kind) {
  if (typeof kind === 'string' && VALID_VAULT_KINDS.includes(kind.trim().toLowerCase())) {
    return kind.trim().toLowerCase();
  }
  return 'custom';
}

function sanitizeVaultId(raw) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (!clean || clean === NONE_VAULT_ID || clean === 'none' || clean === 'all') {
    return `vault-${randomUUID().slice(0, 8)}`;
  }
  return clean;
}

function normalizeTags(tags) {
  const list = normalizeStringList(tags, []);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = item.replace(/^#+/, '').trim().slice(0, 24);
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(clean);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function normalizeContent(content) {
  if (typeof content !== 'string') return '';
  return content.replace(/\s+/g, ' ').trim().slice(0, MAX_CONTENT_CHARS);
}

function defaultDataDir() {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(dshHome, 'gemini-memory');
}

function mergePrefs(base, patch = {}) {
  const merged = { ...base };
  if (typeof patch.enabled === 'boolean') merged.enabled = patch.enabled;
  if (typeof patch.autoInject === 'boolean') merged.autoInject = patch.autoInject;
  if (typeof patch.autoExtract === 'boolean') merged.autoExtract = patch.autoExtract;
  if (typeof patch.skipSubagents === 'boolean') merged.skipSubagents = patch.skipSubagents;
  if (typeof patch.excludeChatProxy === 'boolean') merged.excludeChatProxy = patch.excludeChatProxy;
  if (typeof patch.strictSessionLock === 'boolean') merged.strictSessionLock = patch.strictSessionLock;
  if (typeof patch.defaultVaultId === 'string' && patch.defaultVaultId.trim()) {
    merged.defaultVaultId = patch.defaultVaultId.trim();
  }
  if (typeof patch.sessionBindMode === 'string' && ['auto-default', 'strict-manual'].includes(patch.sessionBindMode)) {
    merged.sessionBindMode = patch.sessionBindMode;
  }
  if (patch.excludeProviders !== undefined) {
    merged.excludeProviders = normalizeStringList(patch.excludeProviders, DEFAULT_PREFS.excludeProviders);
  }
  if (patch.includeProviders !== undefined) {
    merged.includeProviders = normalizeStringList(patch.includeProviders, []);
  }
  if (patch.modelPatterns !== undefined) {
    const patterns = normalizeStringList(patch.modelPatterns, ['gemini', 'gpt']);
    merged.modelPatterns = patterns.length > 0 ? patterns : ['gemini', 'gpt'];
  }
  if (patch.maxPinnedInSystem !== undefined) {
    merged.maxPinnedInSystem = clampInt(patch.maxPinnedInSystem, 0, 20, base.maxPinnedInSystem);
  }
  if (patch.maxRecallItems !== undefined) {
    merged.maxRecallItems = clampInt(patch.maxRecallItems, 1, 20, base.maxRecallItems);
  }
  if (patch.maxRecallChars !== undefined) {
    merged.maxRecallChars = clampInt(patch.maxRecallChars, 200, 3000, base.maxRecallChars);
  }
  if (patch.reinjectEveryTurns !== undefined) {
    merged.reinjectEveryTurns = clampInt(patch.reinjectEveryTurns, 1, 20, base.reinjectEveryTurns);
  }
  if (patch.minTurnsBetweenExtracts !== undefined) {
    merged.minTurnsBetweenExtracts = clampInt(patch.minTurnsBetweenExtracts, 1, 10, base.minTurnsBetweenExtracts);
  }
  if (typeof patch.ebbinghausEnabled === 'boolean') {
    merged.ebbinghausEnabled = patch.ebbinghausEnabled;
  }
  if (typeof patch.ebbinghausProtectPinned === 'boolean') {
    merged.ebbinghausProtectPinned = patch.ebbinghausProtectPinned;
  }
  if (patch.ebbinghausThreshold !== undefined) {
    const n = Number(patch.ebbinghausThreshold);
    if (Number.isFinite(n)) {
      // 兼容前端传百分比（如 15）或小数（如 0.15）
      const normalized = n > 1 ? n / 100 : n;
      merged.ebbinghausThreshold = Math.max(0.05, Math.min(0.5, Number(normalized.toFixed(3))));
    }
  }
  if (patch.ebbinghausDecayScale !== undefined) {
    const n = Number(patch.ebbinghausDecayScale);
    if (Number.isFinite(n)) {
      merged.ebbinghausDecayScale = Math.max(0.2, Math.min(5, Number(n.toFixed(2))));
    }
  }
  if (typeof patch.extractorMode === 'string' && ['endpoint', 'auto', 'custom', 'heuristic'].includes(patch.extractorMode)) {
    merged.extractorMode = patch.extractorMode;
  }
  if (typeof patch.extractorProvider === 'string') {
    merged.extractorProvider = patch.extractorProvider.trim();
  }
  if (typeof patch.extractorModel === 'string') {
    merged.extractorModel = patch.extractorModel.trim();
  }
  if (patch.extractorBaseURLs !== undefined) {
    merged.extractorBaseURLs = normalizeStringList(patch.extractorBaseURLs, [])
      .map((u) => u.replace(/\/+$/, ''))
      .filter((u) => /^https?:\/\//i.test(u));
  }
  if (patch.extractorTimeoutMs !== undefined) {
    merged.extractorTimeoutMs = clampInt(patch.extractorTimeoutMs, 5000, 120000, base.extractorTimeoutMs);
  }
  if (patch.extractorMaxTokens !== undefined) {
    merged.extractorMaxTokens = clampInt(patch.extractorMaxTokens, 256, 4096, base.extractorMaxTokens);
  }
  if (typeof patch.companionStyle === 'string' && ['warm', 'playful', 'gentle'].includes(patch.companionStyle)) {
    merged.companionStyle = patch.companionStyle;
  }
  return merged;
}

function detectLegacyVaultKind(legacyItems) {
  if (!Array.isArray(legacyItems) || legacyItems.length === 0) return 'daily';
  const rpRe = /猫娘|人设|角色扮演|世界观|二次元|猫耳|尾巴|异色瞳|星空猫/;
  const codeRe = /代码|仓库|TypeScript|Python|框架|架构|编译|API|GitHub/;
  let rpHits = 0;
  let codeHits = 0;
  for (const item of legacyItems) {
    const txt = `${item?.content || ''} ${Array.isArray(item?.tags) ? item.tags.join(' ') : ''}`;
    if (rpRe.test(txt)) rpHits += 1;
    if (codeRe.test(txt)) codeHits += 1;
  }
  if (rpHits >= Math.max(2, Math.ceil(legacyItems.length * 0.4))) return 'roleplay';
  if (codeHits >= Math.max(2, Math.ceil(legacyItems.length * 0.5))) return 'coding';
  return 'daily';
}

function formatShortDate(ts) {
  try {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  } catch {
    return '近期';
  }
}

export class CompanionMemoryStore extends EventEmitter {
  /**
   * @param {object} [initialConfig]
   * @param {{ dataDir?: string, logger?: any }} [opts]
   */
  constructor(initialConfig = {}, opts = {}) {
    super();
    this.dataDir = opts.dataDir || initialConfig.dataDir || defaultDataDir();
    this.logger = opts.logger || null;

    this.prefsFile = join(this.dataDir, 'prefs.json');
    this.secretFile = join(this.dataDir, 'secret.json');
    this.vaultsFile = join(this.dataDir, 'vaults.json');
    this.bindingsFile = join(this.dataDir, 'session-bindings.json');
    this.vaultsRootDir = join(this.dataDir, 'vaults');
    this.backupsDir = join(this.dataDir, 'backups');

    this._legacyMemoriesFile = join(this.dataDir, 'memories.json');
    this._legacyActivityFile = join(this.dataDir, 'activity.json');

    const configDefaults = mergePrefs(DEFAULT_PREFS, initialConfig || {});
    const savedPrefs = safeReadJson(this.prefsFile, null);
    this.prefs = savedPrefs && typeof savedPrefs === 'object'
      ? mergePrefs(configDefaults, savedPrefs)
      : configDefaults;
    // 仅迁移一次旧版默认筛选；后续用户明确改回 Gemini-only 时不再覆盖。
    if (savedPrefs && savedPrefs.modelDefaultsVersion !== 2) {
      const patterns = normalizeStringList(savedPrefs.modelPatterns);
      if (patterns.length === 1 && patterns[0].toLowerCase() === 'gemini') {
        this.prefs.modelPatterns = ['gemini', 'gpt'];
      }
      this._persistPrefs();
    }

    const savedSecret = safeReadJson(this.secretFile, null);
    this._extractorApiKey = typeof savedSecret?.extractorApiKey === 'string'
      ? savedSecret.extractorApiKey.trim()
      : '';

    this.vaults = new Map();
    this._vaultMemories = new Map();
    this._vaultActivity = new Map();
    this.sessionBindings = new Map();
    this._sessionRecallCache = new Map();

    this.stats = {
      recalledTurns: 0,
      extractedTurns: 0,
      skippedNonGeminiCount: 0,
      blockedCrossVaultSwitches: 0,
      ebbinghausForgottenCount: 0,
      lastSweepAt: null,
      lastRouteSeen: null,
      lastExtractionAt: null,
      lastExtractionError: null,
    };

    this._initVaultsAndMigrate();
    this._loadSessionBindings();

    if (this.prefs.defaultVaultId !== NONE_VAULT_ID && !this.vaults.has(this.prefs.defaultVaultId)) {
      this.prefs.defaultVaultId = 'daily';
      this._persistPrefs();
    }
  }

  _vaultDir(vaultId) {
    return join(this.vaultsRootDir, vaultId);
  }

  _vaultMemoriesFile(vaultId) {
    return join(this._vaultDir(vaultId), 'memories.json');
  }

  _vaultActivityFile(vaultId) {
    return join(this._vaultDir(vaultId), 'activity.json');
  }

  _hydrateVault(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) return null;
    const now = Date.now();
    const kind = normalizeVaultKind(raw.kind);
    return {
      id: raw.id.trim(),
      name: String(raw.name || raw.id).trim().slice(0, 40),
      kind,
      icon: typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim().slice(0, 6) : '📁',
      color: typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color.trim())
        ? raw.color.trim()
        : '#8b5cf6',
      description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 200) : '',
      companionStyle: ['warm', 'playful', 'gentle'].includes(raw.companionStyle)
        ? raw.companionStyle
        : (kind === 'roleplay' ? 'playful' : kind === 'coding' ? 'gentle' : 'warm'),
      systemHint: typeof raw.systemHint === 'string' ? raw.systemHint.trim().slice(0, 600) : '',
      extractHint: typeof raw.extractHint === 'string' ? raw.extractHint.trim().slice(0, 600) : '',
      builtin: Boolean(raw.builtin),
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now,
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
    };
  }

  _hydrateMemory(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const content = normalizeContent(raw.content);
    if (!content) return null;
    const now = Date.now();
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID().slice(0, 12),
      category: normalizeCategory(raw.category),
      content,
      tags: normalizeTags(raw.tags),
      importance: clampInt(raw.importance, 1, 5, 3),
      emotionTone: normalizeEmotion(raw.emotionTone),
      pinned: Boolean(raw.pinned),
      confidence: typeof raw.confidence === 'number'
        ? Math.max(0.1, Math.min(1, raw.confidence))
        : 0.85,
      source: typeof raw.source === 'string' ? raw.source : 'manual',
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now,
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
      lastRecalledAt: Number.isFinite(raw.lastRecalledAt) ? raw.lastRecalledAt : null,
      recallCount: clampInt(raw.recallCount, 0, 1000000, 0),
      archived: Boolean(raw.archived),
      archivedAt: Number.isFinite(raw.archivedAt) ? raw.archivedAt : null,
      archivedReason: typeof raw.archivedReason === 'string' ? raw.archivedReason : '',
    };
  }

  _initVaultsAndMigrate() {
    const savedVaults = safeReadJson(this.vaultsFile, null);
    const isFreshV2 = !savedVaults || !Array.isArray(savedVaults.vaults);
    const now = Date.now();

    for (const def of BUILTIN_VAULTS) {
      this.vaults.set(def.id, {
        ...def,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (savedVaults && Array.isArray(savedVaults.vaults)) {
      for (const raw of savedVaults.vaults) {
        const hydrated = this._hydrateVault(raw);
        if (hydrated) {
          this.vaults.set(hydrated.id, hydrated);
        }
      }
    }

    for (const vaultId of this.vaults.keys()) {
      const memData = safeReadJson(this._vaultMemoriesFile(vaultId), { version: 2, items: [] });
      const items = Array.isArray(memData?.items)
        ? memData.items.map((x) => this._hydrateMemory(x)).filter(Boolean)
        : [];
      this._vaultMemories.set(vaultId, items);

      const actData = safeReadJson(this._vaultActivityFile(vaultId), { items: [] });
      const actItems = Array.isArray(actData?.items) ? actData.items.slice(0, MAX_ACTIVITY_ITEMS) : [];
      this._vaultActivity.set(vaultId, actItems);
    }

    if (isFreshV2 && existsSync(this._legacyMemoriesFile)) {
      const legacy = safeReadJson(this._legacyMemoriesFile, null);
      const legacyItems = Array.isArray(legacy?.items)
        ? legacy.items.map((x) => this._hydrateMemory(x)).filter(Boolean)
        : [];

      if (legacyItems.length > 0) {
        const targetVaultId = detectLegacyVaultKind(legacyItems);
        const existingTarget = this._vaultMemories.get(targetVaultId) || [];
        if (existingTarget.length === 0) {
          this._vaultMemories.set(targetVaultId, legacyItems);
          this._persistVaultMemories(targetVaultId);
        }

        if (existsSync(this._legacyActivityFile)) {
          const legacyAct = safeReadJson(this._legacyActivityFile, null);
          if (Array.isArray(legacyAct?.items) && legacyAct.items.length > 0) {
            this._vaultActivity.set(
              targetVaultId,
              legacyAct.items.slice(0, MAX_ACTIVITY_ITEMS).map((a) => ({ ...a, vaultId: targetVaultId }))
            );
            this._persistVaultActivity(targetVaultId);
          }
        }

        const legacySessions = new Set(legacyItems.map((m) => m.sessionId).filter(Boolean));
        for (const sid of legacySessions) {
          this.sessionBindings.set(sid, {
            sessionId: sid,
            vaultId: targetVaultId,
            locked: true,
            boundAt: now,
            lockedAt: now,
            turnCount: 1,
            lastRoute: null,
            migratedFromV1: true,
          });
        }

        try {
          const bakPath = join(this.dataDir, 'memories.v1-migrated.bak.json');
          if (!existsSync(bakPath)) {
            copyFileSync(this._legacyMemoriesFile, bakPath);
          }
        } catch { /* ignore */ }

        this._persistVaults();
        this._persistSessionBindings();
        this.createBackup({
          vaultId: targetVaultId,
          scope: 'vault',
          label: `v1 升级自动迁移备份 (${this.vaults.get(targetVaultId)?.name || targetVaultId})`,
        });
      }
    }

    this._persistVaults();
  }

  _loadSessionBindings() {
    const saved = safeReadJson(this.bindingsFile, null);
    if (saved && saved.bindings && typeof saved.bindings === 'object') {
      for (const [sid, raw] of Object.entries(saved.bindings)) {
        if (!sid || !raw || typeof raw !== 'object') continue;
        const vaultId = typeof raw.vaultId === 'string' && raw.vaultId ? raw.vaultId : NONE_VAULT_ID;
        const rawInjected = raw.injectedMemoryVersions && typeof raw.injectedMemoryVersions === 'object'
          ? raw.injectedMemoryVersions
          : {};
        const injectedMemoryVersions = {};
        for (const [mid, ts] of Object.entries(rawInjected)) {
          if (mid && Number.isFinite(ts)) injectedMemoryVersions[mid] = ts;
        }
        this.sessionBindings.set(sid, {
          sessionId: sid,
          vaultId,
          locked: Boolean(raw.locked),
          boundAt: Number.isFinite(raw.boundAt) ? raw.boundAt : Date.now(),
          lockedAt: Number.isFinite(raw.lockedAt) ? raw.lockedAt : null,
          turnCount: clampInt(raw.turnCount, 0, 1000000, 0),
          lastRoute: raw.lastRoute || null,
          frozenSystemPrompt: typeof raw.frozenSystemPrompt === 'string' ? raw.frozenSystemPrompt : null,
          frozenCoreIds: Array.isArray(raw.frozenCoreIds) ? raw.frozenCoreIds.filter((x) => typeof x === 'string') : null,
          injectedMemoryVersions,
        });
      }
    }
  }

  _persistVaults() {
    try {
      atomicWriteJson(this.vaultsFile, {
        version: 2,
        updatedAt: Date.now(),
        vaults: Array.from(this.vaults.values()),
      });
    } catch (err) {
      this.logger?.warn?.('[gemini-memory] failed to persist vaults:', err);
    }
  }

  _persistSessionBindings() {
    try {
      const obj = {};
      for (const [sid, binding] of this.sessionBindings.entries()) {
        obj[sid] = binding;
      }
      atomicWriteJson(this.bindingsFile, {
        version: 2,
        updatedAt: Date.now(),
        bindings: obj,
      });
    } catch (err) {
      this.logger?.warn?.('[gemini-memory] failed to persist session bindings:', err);
    }
  }

  _persistVaultMemories(vaultId) {
    if (!this.vaults.has(vaultId)) return;
    try {
      atomicWriteJson(this._vaultMemoriesFile(vaultId), {
        version: 2,
        vaultId,
        updatedAt: Date.now(),
        items: this._vaultMemories.get(vaultId) || [],
      });
    } catch (err) {
      this.logger?.warn?.(`[gemini-memory] failed to persist memories for vault ${vaultId}:`, err);
    }
  }

  _persistVaultActivity(vaultId) {
    if (!this.vaults.has(vaultId)) return;
    try {
      atomicWriteJson(this._vaultActivityFile(vaultId), {
        version: 2,
        vaultId,
        updatedAt: Date.now(),
        items: (this._vaultActivity.get(vaultId) || []).slice(0, MAX_ACTIVITY_ITEMS),
      });
    } catch {
      /* 活动日志落盘失败不影响主流程 */
    }
  }

  _persistPrefs() {
    try {
      atomicWriteJson(this.prefsFile, this.prefs);
    } catch (err) {
      this.logger?.warn?.('[gemini-memory] failed to persist prefs:', err);
    }
  }

  _resolveTargetVaultId(vaultId) {
    if (typeof vaultId === 'string' && vaultId.trim()) {
      const id = vaultId.trim();
      if (this.vaults.has(id)) return id;
      return null;
    }
    if (this.prefs.defaultVaultId && this.vaults.has(this.prefs.defaultVaultId)) {
      return this.prefs.defaultVaultId;
    }
    return this.vaults.keys().next().value || null;
  }

  // ==========================================================================
  // 凭据与偏好管理
  // ==========================================================================

  getExtractorApiKey() {
    if (this._extractorApiKey) return this._extractorApiKey;
    const envKey = process.env.GEMINI_MEMORY_API_KEY || process.env.RC_GEMINI_API_KEY || '';
    return typeof envKey === 'string' ? envKey.trim() : '';
  }

  setExtractorApiKey(rawKey) {
    const clean = typeof rawKey === 'string' ? rawKey.trim() : '';
    this._extractorApiKey = clean;
    try {
      atomicWriteJson(this.secretFile, {
        updatedAt: Date.now(),
        extractorApiKey: clean,
      });
    } catch (err) {
      this.logger?.warn?.('[gemini-memory] failed to persist extractor secret:', err);
    }
    this.emit('state', this.getState());
  }

  getExtractorKeyMeta() {
    const key = this.getExtractorApiKey();
    if (!key) return { hasApiKey: false, apiKeyMasked: '', source: null };
    const masked = key.length > 12 ? `${key.slice(0, 6)}***${key.slice(-4)}` : `${key.slice(0, 2)}***`;
    const source = this._extractorApiKey
      ? 'secret-file'
      : (process.env.GEMINI_MEMORY_API_KEY ? 'env:GEMINI_MEMORY_API_KEY' : 'env:RC_GEMINI_API_KEY');
    return { hasApiKey: true, apiKeyMasked: masked, source };
  }

  updatePrefs(patch = {}) {
    if (patch?.clearExtractorApiKey === true) {
      this.setExtractorApiKey('');
    } else if (typeof patch?.extractorApiKey === 'string' && patch.extractorApiKey.trim()) {
      this.setExtractorApiKey(patch.extractorApiKey.trim());
    }
    const next = mergePrefs(this.prefs, patch);
    if (next.defaultVaultId !== NONE_VAULT_ID && !this.vaults.has(next.defaultVaultId)) {
      next.defaultVaultId = this.prefs.defaultVaultId;
    }
    this.prefs = next;
    this._persistPrefs();
    this.emit('state', this.getState());
    return { ...this.prefs };
  }

  // ==========================================================================
  // 多记忆库（Vault）管理
  // ==========================================================================

  getVault(vaultId) {
    if (vaultId === NONE_VAULT_ID) {
      return {
        id: NONE_VAULT_ID,
        name: '纯净无记忆',
        kind: 'none',
        icon: '🚫',
        color: '#6b7280',
        description: '本会话完全不读取、不注入、不记录任何长期记忆。',
        builtin: true,
      };
    }
    const v = this.vaults.get(vaultId);
    return v ? { ...v } : null;
  }

  listVaults() {
    const bindingCounts = new Map();
    for (const b of this.sessionBindings.values()) {
      bindingCounts.set(b.vaultId, (bindingCounts.get(b.vaultId) || 0) + 1);
    }

    const list = [];
    for (const v of this.vaults.values()) {
      const items = this._vaultMemories.get(v.id) || [];
      const active = items.filter((m) => !m.archived);
      const byCategory = {};
      for (const cat of VALID_CATEGORIES) byCategory[cat] = 0;
      for (const m of active) byCategory[m.category] = (byCategory[m.category] || 0) + 1;

      list.push({
        ...v,
        categoryLabels: VAULT_CATEGORY_LABELS[v.kind] || VAULT_CATEGORY_LABELS.custom,
        counts: {
          total: active.length,
          archived: items.length - active.length,
          pinned: active.filter((m) => m.pinned).length,
          byCategory,
        },
        boundSessions: bindingCounts.get(v.id) || 0,
      });
    }
    return list;
  }

  createVault(input = {}) {
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 40) : '';
    if (!name) return { ok: false, error: '记忆库名称不能为空' };

    let id = input.id ? sanitizeVaultId(input.id) : sanitizeVaultId(name);
    if (this.vaults.has(id)) {
      id = `${id}-${randomUUID().slice(0, 4)}`;
    }

    const kind = normalizeVaultKind(input.kind || 'custom');
    const cloneSourceVault = typeof input.cloneFromVaultId === 'string'
      ? this.vaults.get(input.cloneFromVaultId)
      : null;
    if (cloneSourceVault && (cloneSourceVault.kind === 'gpt') !== (kind === 'gpt')) {
      return { ok: false, error: 'GPT 与 Gemini 类型记忆库之间不允许克隆，避免跨模型记忆泄漏' };
    }
    const now = Date.now();
    const vault = {
      id,
      name,
      kind,
      icon: typeof input.icon === 'string' && input.icon.trim()
        ? input.icon.trim().slice(0, 6)
        : (kind === 'roleplay' ? '🎭' : kind === 'coding' ? '💻' : kind === 'gpt' ? '🤖' : kind === 'daily' ? '💬' : '✨'),
      color: typeof input.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(input.color.trim())
        ? input.color.trim()
        : (kind === 'roleplay' ? '#ec4899' : kind === 'coding' ? '#0ea5e9' : kind === 'gpt' ? '#10a37f' : '#10b981'),
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 200) : '',
      companionStyle: ['warm', 'playful', 'gentle'].includes(input.companionStyle)
        ? input.companionStyle
        : (kind === 'roleplay' ? 'playful' : kind === 'coding' ? 'gentle' : 'warm'),
      systemHint: typeof input.systemHint === 'string' ? input.systemHint.trim().slice(0, 600) : '',
      extractHint: typeof input.extractHint === 'string' ? input.extractHint.trim().slice(0, 600) : '',
      builtin: false,
      createdAt: now,
      updatedAt: now,
    };

    let initialItems = [];
    if (typeof input.cloneFromVaultId === 'string' && this.vaults.has(input.cloneFromVaultId)) {
      const src = this._vaultMemories.get(input.cloneFromVaultId) || [];
      initialItems = src.map((m) => ({
        ...m,
        tags: [...m.tags],
        id: randomUUID().slice(0, 12),
        sessionId: '',
        source: `clone:${input.cloneFromVaultId}`,
      }));
    }

    this.vaults.set(id, vault);
    this._vaultMemories.set(id, initialItems);
    this._vaultActivity.set(id, []);
    this._persistVaults();
    this._persistVaultMemories(id);
    this._persistVaultActivity(id);

    this.recordActivity(id, {
      kind: 'vault',
      summary: input.cloneFromVaultId
        ? `从「${this.vaults.get(input.cloneFromVaultId)?.name || input.cloneFromVaultId}」克隆创建了独立记忆库「${name}」（${initialItems.length} 条）`
        : `创建了全新的独立记忆库「${name}」`,
    });
    this.emit('state', this.getState());
    return { ok: true, vault: { ...vault }, clonedCount: initialItems.length };
  }

  updateVault(vaultId, patch = {}) {
    const v = this.vaults.get(vaultId);
    if (!v) return { ok: false, error: '未找到指定记忆库' };
    if (typeof patch.name === 'string' && patch.name.trim()) v.name = patch.name.trim().slice(0, 40);
    if (!v.builtin && typeof patch.kind === 'string') {
      const nextKind = normalizeVaultKind(patch.kind);
      if ((v.kind === 'gpt') !== (nextKind === 'gpt')) {
        return { ok: false, error: '不允许在 GPT 与 Gemini 记忆库类型之间切换；请创建新的独立库' };
      }
      v.kind = nextKind;
    }
    if (typeof patch.icon === 'string' && patch.icon.trim()) v.icon = patch.icon.trim().slice(0, 6);
    if (typeof patch.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(patch.color.trim())) v.color = patch.color.trim();
    if (typeof patch.description === 'string') v.description = patch.description.trim().slice(0, 200);
    if (['warm', 'playful', 'gentle'].includes(patch.companionStyle)) v.companionStyle = patch.companionStyle;
    if (typeof patch.systemHint === 'string') v.systemHint = patch.systemHint.trim().slice(0, 600);
    if (typeof patch.extractHint === 'string') v.extractHint = patch.extractHint.trim().slice(0, 600);
    v.updatedAt = Date.now();
    this._persistVaults();
    this.emit('state', this.getState());
    return { ok: true, vault: { ...v } };
  }

  deleteVault(vaultId, { force = false } = {}) {
    const v = this.vaults.get(vaultId);
    if (!v) return { ok: false, error: '未找到指定记忆库' };
    if (v.builtin) return { ok: false, error: '内置基础记忆库（日常聊天 / 角色扮演 / 编程伙伴）不可删除，可清空或备份恢复' };

    const boundSids = [];
    for (const [sid, b] of this.sessionBindings.entries()) {
      if (b.vaultId === vaultId) boundSids.push(sid);
    }
    if (boundSids.length > 0 && !force) {
      return {
        ok: false,
        code: 'VAULT_IN_USE',
        error: `仍有 ${boundSids.length} 个会话绑定到此记忆库，请确认强制删除（已绑定会话将自动降级为纯净无记忆，绝不串库）`,
      };
    }

    if ((this._vaultMemories.get(vaultId) || []).length > 0) {
      this.createBackup({
        vaultId,
        scope: 'vault',
        label: `删除前自动留底 (${v.name})`,
      });
    }

    for (const sid of boundSids) {
      const b = this.sessionBindings.get(sid);
      if (b) {
        b.vaultId = NONE_VAULT_ID;
        b.locked = true;
      }
    }
    if (boundSids.length > 0) this._persistSessionBindings();

    if (this.prefs.defaultVaultId === vaultId) {
      this.prefs.defaultVaultId = 'daily';
      this._persistPrefs();
    }

    this.vaults.delete(vaultId);
    this._vaultMemories.delete(vaultId);
    this._vaultActivity.delete(vaultId);
    try {
      rmSync(this._vaultDir(vaultId), { recursive: true, force: true });
    } catch { /* ignore */ }
    this._persistVaults();
    this._invalidateSessionRecallCache();
    this.emit('state', this.getState());
    return { ok: true };
  }

  // ==========================================================================
  // 单会话单记忆库强制锁定（防记忆污染核心防线）
  // ==========================================================================

  getSessionBinding(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') return null;
    const b = this.sessionBindings.get(sessionId);
    if (!b) return null;
    const vault = this.getVault(b.vaultId);
    return {
      ...b,
      vaultName: vault?.name || '纯净无记忆',
      vaultIcon: vault?.icon || '🚫',
      vaultKind: vault?.kind || 'none',
    };
  }

  listSessionBindings(limit = 50) {
    return Array.from(this.sessionBindings.values())
      .sort((a, b) => (b.lockedAt || b.boundAt || 0) - (a.lockedAt || a.boundAt || 0))
      .slice(0, limit)
      .map((b) => {
        const vault = this.getVault(b.vaultId);
        return {
          ...b,
          vaultName: vault?.name || '纯净无记忆',
          vaultIcon: vault?.icon || '🚫',
          vaultKind: vault?.kind || 'none',
        };
      });
  }

  bindSession(sessionId, vaultId, opts = {}) {
    if (!sessionId || typeof sessionId !== 'string') {
      return { ok: false, error: '缺少有效的 sessionId' };
    }
    const targetId = typeof vaultId === 'string' ? vaultId.trim() : '';
    if (targetId !== NONE_VAULT_ID && !this.vaults.has(targetId)) {
      return { ok: false, error: `指定的记忆库 "${targetId}" 不存在` };
    }

    const existing = this.sessionBindings.get(sessionId);
    const now = Date.now();
    // 除「纯净无记忆 (__none__)」外，只要选定具体记忆库即直接硬锁定生效，彻底防污染
    const shouldLockTarget = targetId !== NONE_VAULT_ID;

    if (existing) {
      if (existing.vaultId === targetId) {
        if ((shouldLockTarget || opts.lock) && !existing.locked) {
          existing.locked = true;
          existing.lockedAt = now;
          this._persistSessionBindings();
          this.emit('state', this.getState());
        }
        return { ok: true, binding: this.getSessionBinding(sessionId), unchanged: true };
      }

      // 允许从「纯净无记忆 (__none__)」单向切换到任意具体记忆库（此前零注入零写入，不存在跨库污染风险）；
      // 但已锁定在具体记忆库的会话仍严格禁止中途切换到其他库。
      const upgradingFromNone = existing.vaultId === NONE_VAULT_ID && targetId !== NONE_VAULT_ID;
      if (existing.locked && this.prefs.strictSessionLock !== false && !upgradingFromNone) {
        this.stats.blockedCrossVaultSwitches += 1;
        this.emit('state', this.getState());
        const lockedVault = this.getVault(existing.vaultId);
        return {
          ok: false,
          code: 'SESSION_LOCKED',
          error: `防污染保护：本会话已强制锁定在「${lockedVault?.name || existing.vaultId}」记忆库，不允许中途切换。如需使用其他记忆库，请新建一个会话。`,
          binding: this.getSessionBinding(sessionId),
        };
      }

      existing.vaultId = targetId;
      existing.boundAt = now;
      existing.frozenSystemPrompt = null;
      existing.frozenCoreIds = null;
      existing.injectedMemoryVersions = {};
      existing.locked = shouldLockTarget;
      existing.lockedAt = shouldLockTarget ? now : null;
      this._persistSessionBindings();
      this._invalidateSessionRecallCache(sessionId);
      this.emit('state', this.getState());
      return { ok: true, binding: this.getSessionBinding(sessionId) };
    }

    const binding = {
      sessionId,
      vaultId: targetId,
      locked: shouldLockTarget,
      boundAt: now,
      lockedAt: shouldLockTarget ? now : null,
      turnCount: 0,
      lastRoute: null,
      frozenSystemPrompt: null,
      frozenCoreIds: null,
      injectedMemoryVersions: {},
    };
    this.sessionBindings.set(sessionId, binding);
    this._persistSessionBindings();
    this.emit('state', this.getState());
    return { ok: true, binding: this.getSessionBinding(sessionId) };
  }

  resolveSessionVault(sessionId, { lockOnUse = false, route = null, incrementTurn = false } = {}) {
    if (!sessionId || typeof sessionId !== 'string') {
      return { vaultId: null, active: false, reason: 'missing-session-id' };
    }

    const now = Date.now();
    let binding = this.sessionBindings.get(sessionId);
    const family = getRouteFamily(route);
    if (route && !family) {
      return { vaultId: null, active: false, reason: 'unsupported-model-family' };
    }
    // 已有绑定不可因切换模型被重写，且跨模型不能读/写该库。
    if (family && binding && binding.vaultId !== NONE_VAULT_ID) {
      const vault = this.vaults.get(binding.vaultId);
      if (vault && (vault.kind === 'gpt') !== (family === 'gpt')) {
        return { vaultId: binding.vaultId, active: false, reason: 'model-vault-mismatch',
          binding: this.getSessionBinding(sessionId) };
      }
    }

    if (!binding) {
      if (this.prefs.sessionBindMode === 'strict-manual') {
        return {
          vaultId: null,
          active: false,
          unbound: true,
          reason: 'strict-manual-unbound',
        };
      }
      const requestedDefaultId = this.prefs.defaultVaultId === NONE_VAULT_ID
        ? NONE_VAULT_ID
        : (this.vaults.has(this.prefs.defaultVaultId) ? this.prefs.defaultVaultId : 'daily');
      const defaultId = requestedDefaultId === NONE_VAULT_ID ? NONE_VAULT_ID
        : family === 'gpt' ? 'gpt'
        : this.vaults.get(requestedDefaultId)?.kind === 'gpt' ? 'daily' : requestedDefaultId;

      binding = {
        sessionId,
        vaultId: defaultId,
        locked: Boolean(lockOnUse),
        boundAt: now,
        lockedAt: lockOnUse ? now : null,
        turnCount: incrementTurn ? 1 : 0,
        lastRoute: route || null,
        frozenSystemPrompt: null,
        frozenCoreIds: null,
        injectedMemoryVersions: {},
      };
      this.sessionBindings.set(sessionId, binding);
      this._persistSessionBindings();
      this.emit('state', this.getState());
    } else {
      let dirty = false;
      if (binding.vaultId !== NONE_VAULT_ID && !this.vaults.has(binding.vaultId)) {
        binding.vaultId = NONE_VAULT_ID;
        binding.locked = true;
        dirty = true;
      }
      if (lockOnUse && !binding.locked) {
        binding.locked = true;
        binding.lockedAt = now;
        dirty = true;
      }
      if (incrementTurn) {
        binding.turnCount = (binding.turnCount || 0) + 1;
        dirty = true;
      }
      if (route && route.model) {
        binding.lastRoute = { provider: route.provider || '', model: route.model || '' };
        dirty = true;
      }
      if (dirty) {
        this._persistSessionBindings();
        this.emit('state', this.getState());
      }
    }

    if (binding.vaultId === NONE_VAULT_ID) {
      return {
        vaultId: NONE_VAULT_ID,
        active: false,
        locked: binding.locked,
        reason: 'vault-none',
        binding: this.getSessionBinding(sessionId),
      };
    }

    return {
      vaultId: binding.vaultId,
      active: true,
      locked: binding.locked,
      vault: this.getVault(binding.vaultId),
      binding: this.getSessionBinding(sessionId),
    };
  }

  // ==========================================================================
  // 快照备份与恢复管理（backups/）
  // ==========================================================================

  createBackup({ vaultId = null, scope = 'vault', label = '' } = {}) {
    mkdirSync(this.backupsDir, { recursive: true });
    const now = Date.now();
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const id = `bak-${stamp}-${randomUUID().slice(0, 6)}`;

    let payload;
    if (scope === 'all') {
      const vaultsDump = [];
      let totalItems = 0;
      for (const v of this.vaults.values()) {
        const items = (this._vaultMemories.get(v.id) || []).map((m) => ({ ...m, tags: [...m.tags] }));
        totalItems += items.length;
        vaultsDump.push({ vault: { ...v }, items });
      }
      payload = {
        version: 2,
        id,
        scope: 'all',
        label: (label || '全部记忆库完整备份').trim().slice(0, 80),
        vaultId: null,
        vaultName: '全部记忆库',
        vaultCount: vaultsDump.length,
        memoryCount: totalItems,
        createdAt: now,
        vaults: vaultsDump,
      };
    } else {
      const targetId = this._resolveTargetVaultId(vaultId);
      if (!targetId) return { ok: false, error: '未找到要备份的记忆库' };
      const vault = this.vaults.get(targetId);
      const items = (this._vaultMemories.get(targetId) || []).map((m) => ({ ...m, tags: [...m.tags] }));
      payload = {
        version: 2,
        id,
        scope: 'vault',
        label: (label || `${vault.name} 快照备份`).trim().slice(0, 80),
        vaultId: targetId,
        vaultName: vault.name,
        vaultCount: 1,
        memoryCount: items.length,
        createdAt: now,
        vault: { ...vault },
        items,
      };
    }

    const filePath = join(this.backupsDir, `${id}.json`);
    atomicWriteJson(filePath, payload);
    this._pruneOldBackups();

    const summary = this._backupSummary(payload);
    this.emit('state', this.getState());
    return { ok: true, backup: summary };
  }

  _backupSummary(doc) {
    return {
      id: doc.id,
      scope: doc.scope || 'vault',
      label: doc.label || doc.id,
      vaultId: doc.vaultId || null,
      vaultName: doc.vaultName || '',
      vaultCount: doc.vaultCount || 1,
      memoryCount: doc.memoryCount || 0,
      createdAt: doc.createdAt || 0,
    };
  }

  _pruneOldBackups() {
    try {
      const files = readdirSync(this.backupsDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const doc = safeReadJson(join(this.backupsDir, f), null);
          return { file: f, createdAt: doc?.createdAt || 0 };
        })
        .sort((a, b) => b.createdAt - a.createdAt);
      for (const stale of files.slice(MAX_BACKUPS)) {
        try { rmSync(join(this.backupsDir, stale.file), { force: true }); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  listBackups({ vaultId = '' } = {}) {
    if (!existsSync(this.backupsDir)) return [];
    const out = [];
    try {
      for (const f of readdirSync(this.backupsDir)) {
        if (!f.endsWith('.json')) continue;
        const doc = safeReadJson(join(this.backupsDir, f), null);
        if (!doc || !doc.id) continue;
        if (vaultId && doc.scope === 'vault' && doc.vaultId !== vaultId) continue;
        out.push(this._backupSummary(doc));
      }
    } catch { /* ignore */ }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  restoreBackup(backupId, { mode = 'replace', targetVaultId = '', newVaultName = '' } = {}) {
    if (!backupId || typeof backupId !== 'string' || /[/\\]/.test(backupId)) {
      return { ok: false, error: '无效的备份 ID' };
    }
    const filePath = join(this.backupsDir, `${backupId}.json`);
    const doc = safeReadJson(filePath, null);
    if (!doc) return { ok: false, error: '未找到指定备份文件' };

    if (doc.scope === 'all' && Array.isArray(doc.vaults)) {
      this.createBackup({ scope: 'all', label: '全库恢复前自动安全快照' });
      let restoredVaults = 0;
      let restoredItems = 0;
      for (const entry of doc.vaults) {
        const vMeta = this._hydrateVault(entry.vault);
        if (!vMeta) continue;
        if (!this.vaults.has(vMeta.id)) {
          this.vaults.set(vMeta.id, vMeta);
        }
        const items = Array.isArray(entry.items)
          ? entry.items.map((m) => this._hydrateMemory(m)).filter(Boolean)
          : [];
        if (mode === 'merge') {
          this.importMemories(items, vMeta.id);
        } else {
          this._vaultMemories.set(vMeta.id, items);
          this._persistVaultMemories(vMeta.id);
        }
        restoredVaults += 1;
        restoredItems += items.length;
      }
      this._persistVaults();
      this._invalidateSessionRecallCache();
      this.emit('state', this.getState());
      return { ok: true, scope: 'all', restoredVaults, restoredItems };
    }

    const items = Array.isArray(doc.items)
      ? doc.items.map((m) => this._hydrateMemory(m)).filter(Boolean)
      : [];

    if (mode === 'new-vault') {
      const baseMeta = doc.vault || {};
      const created = this.createVault({
        name: (newVaultName || `${baseMeta.name || doc.vaultName || '恢复库'} (副本)`).trim().slice(0, 40),
        kind: baseMeta.kind || 'custom',
        icon: baseMeta.icon || '📦',
        color: baseMeta.color || '#10b981',
        description: baseMeta.description || `从备份 ${doc.label} 恢复`,
        companionStyle: baseMeta.companionStyle || 'warm',
        systemHint: baseMeta.systemHint || '',
        extractHint: baseMeta.extractHint || '',
      });
      if (!created.ok) return created;
      this._vaultMemories.set(created.vault.id, items.map((m) => ({ ...m, id: randomUUID().slice(0, 12) })));
      this._persistVaultMemories(created.vault.id);
      this.emit('state', this.getState());
      return { ok: true, mode: 'new-vault', vault: created.vault, restoredItems: items.length };
    }

    const destId = this._resolveTargetVaultId(targetVaultId || doc.vaultId);
    if (!destId) return { ok: false, error: '目标记忆库不存在' };
    const sourceKind = normalizeVaultKind(doc.vault?.kind || 'custom');
    const destinationVault = this.vaults.get(destId);
    if (destinationVault && (sourceKind === 'gpt') !== (destinationVault.kind === 'gpt')) {
      return { ok: false, error: 'GPT 与 Gemini 类型记忆库之间不允许恢复或合并快照，避免跨模型记忆泄漏' };
    }

    if (mode === 'merge') {
      const summary = this.importMemories(items, destId);
      this.recordActivity(destId, {
        kind: 'backup',
        summary: `从快照「${doc.label}」合并恢复了记忆（新增 ${summary.added}，合并 ${summary.merged}）`,
      });
      return { ok: true, mode: 'merge', vaultId: destId, ...summary };
    }

    if ((this._vaultMemories.get(destId) || []).length > 0) {
      this.createBackup({
        vaultId: destId,
        scope: 'vault',
        label: `覆盖恢复前自动留底 (${this.vaults.get(destId)?.name || destId})`,
      });
    }
    this._vaultMemories.set(destId, items);
    this._persistVaultMemories(destId);
    this._invalidateSessionRecallCache();
    this.recordActivity(destId, {
      kind: 'backup',
      summary: `已从快照「${doc.label}」回滚恢复 ${items.length} 条记忆`,
    });
    this.emit('memories', { vaultId: destId, items: this.listMemories({ vaultId: destId }) });
    this.emit('state', this.getState());
    return { ok: true, mode: 'replace', vaultId: destId, restoredItems: items.length };
  }

  deleteBackup(backupId) {
    if (!backupId || typeof backupId !== 'string' || /[/\\]/.test(backupId)) return false;
    const filePath = join(this.backupsDir, `${backupId}.json`);
    if (!existsSync(filePath)) return false;
    try {
      rmSync(filePath, { force: true });
      this.emit('state', this.getState());
      return true;
    } catch {
      return false;
    }
  }

  // ==========================================================================
  // 活动轨迹与统计
  // ==========================================================================

  recordActivity(vaultIdOrEntry, maybeEntry) {
    let vaultId;
    let entry;
    if (typeof vaultIdOrEntry === 'string') {
      vaultId = vaultIdOrEntry;
      entry = maybeEntry || {};
    } else {
      entry = vaultIdOrEntry || {};
      vaultId = entry.vaultId || this._resolveTargetVaultId();
    }

    const vault = vaultId ? this.getVault(vaultId) : null;
    const item = {
      id: randomUUID().slice(0, 10),
      time: Date.now(),
      vaultId: vaultId || null,
      vaultName: vault?.name || '',
      vaultIcon: vault?.icon || '',
      ...entry,
    };

    if (vaultId && this.vaults.has(vaultId)) {
      const list = this._vaultActivity.get(vaultId) || [];
      list.unshift(item);
      if (list.length > MAX_ACTIVITY_ITEMS) list.length = MAX_ACTIVITY_ITEMS;
      this._vaultActivity.set(vaultId, list);
      this._persistVaultActivity(vaultId);
    }

    this.emit('activity', item);
    return item;
  }

  listActivity({ vaultId = '', limit = 50 } = {}) {
    if (vaultId && this.vaults.has(vaultId)) {
      return (this._vaultActivity.get(vaultId) || []).slice(0, limit);
    }
    const merged = [];
    for (const list of this._vaultActivity.values()) {
      merged.push(...list);
    }
    return merged.sort((a, b) => b.time - a.time).slice(0, limit);
  }

  recordSkippedNonGemini(route, reason) {
    this.stats.skippedNonGeminiCount += 1;
    this.stats.lastRouteSeen = {
      provider: route?.provider || '',
      model: route?.model || '',
      matched: false,
      reason,
      time: Date.now(),
    };
    this.emit('state', this.getState());
  }

  recordMatchedGemini(route, reason, vaultId = null) {
    const vault = vaultId ? this.getVault(vaultId) : null;
    this.stats.lastRouteSeen = {
      provider: route?.provider || '',
      model: route?.model || '',
      matched: true,
      reason,
      vaultId: vaultId || null,
      vaultName: vault?.name || '',
      time: Date.now(),
    };
    this.emit('state', this.getState());
  }

  getState(activeVaultId = '') {
    const vaults = this.listVaults();
    const targetId = activeVaultId && this.vaults.has(activeVaultId)
      ? activeVaultId
      : (this.vaults.has(this.prefs.defaultVaultId) ? this.prefs.defaultVaultId : vaults[0]?.id || 'daily');
    const targetVault = vaults.find((v) => v.id === targetId) || vaults[0];

    let grandTotal = 0;
    let grandPinned = 0;
    for (const v of vaults) {
      grandTotal += v.counts.total;
      grandPinned += v.counts.pinned;
    }

    return {
      prefs: { ...this.prefs },
      extractorSecret: this.getExtractorKeyMeta(),
      activeVaultId: targetId,
      vaults,
      noneVault: this.getVault(NONE_VAULT_ID),
      counts: targetVault ? targetVault.counts : { total: 0, archived: 0, pinned: 0, byCategory: {} },
      grandCounts: { total: grandTotal, pinned: grandPinned, vaultCount: vaults.length },
      categories: MEMORY_CATEGORIES,
      backupsCount: this.listBackups().length,
      sessionBindings: this.listSessionBindings(30),
      stats: { ...this.stats },
      dataDir: this.dataDir,
    };
  }

  // ==========================================================================
  // 严格按 Vault 隔离的记忆 CRUD、导入导出
  // ==========================================================================

  listMemories(opts = {}) {
    const vaultId = this._resolveTargetVaultId(opts.vaultId);
    if (!vaultId) return [];
    const items = this._vaultMemories.get(vaultId) || [];

    const q = typeof opts.q === 'string' ? opts.q.trim().toLowerCase() : '';
    const category = typeof opts.category === 'string' ? opts.category.trim().toLowerCase() : '';
    const includeArchived = Boolean(opts.includeArchived);
    const archivedOnly = Boolean(opts.archivedOnly);
    const pinnedOnly = Boolean(opts.pinnedOnly);
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();

    const list = items.filter((m) => {
      if (archivedOnly) {
        if (!m.archived) return false;
      } else if (!includeArchived && m.archived) {
        return false;
      }
      if (pinnedOnly && !m.pinned) return false;
      if (category && category !== 'all' && m.category !== category) return false;
      if (q) {
        const hay = `${m.content} ${m.tags.join(' ')} ${MEMORY_CATEGORIES[m.category]?.label || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = list.sort((a, b) => {
      if (archivedOnly) {
        return (b.archivedAt || b.updatedAt || 0) - (a.archivedAt || a.updatedAt || 0);
      }
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (b.importance !== a.importance) return b.importance - a.importance;
      return b.updatedAt - a.updatedAt;
    });

    return sorted.map((m) => ({
      ...m,
      ebbinghaus: computeMemoryRetention(m, now, this.prefs),
    }));
  }

  upsertMemory(input, explicitVaultId = '') {
    const vaultId = this._resolveTargetVaultId(explicitVaultId || input?.vaultId);
    if (!vaultId) return null;

    const content = normalizeContent(input?.content);
    if (!content || content.length < 2) return null;

    const list = this._vaultMemories.get(vaultId) || [];
    const category = normalizeCategory(input.category);
    const tags = normalizeTags(input.tags);
    const importance = clampInt(input.importance, 1, 5, category === 'identity' || category === 'promise' ? 4 : 3);
    const emotionTone = normalizeEmotion(input.emotionTone);
    const pinned = typeof input.pinned === 'boolean'
      ? input.pinned
      : (category === 'identity' && importance >= 5);
    const now = Date.now();

    let bestMatch = null;
    let bestSim = 0;
    for (const existing of list) {
      if (existing.archived) continue;
      const sim = textSimilarity(existing.content, content);
      const sameCatBonus = existing.category === category ? 0.08 : 0;
      const score = sim + sameCatBonus;
      if (sim >= 0.62 && score > bestSim) {
        bestSim = score;
        bestMatch = existing;
      }
    }

    if (bestMatch) {
      if (content.length >= bestMatch.content.length * 0.85 || input.forceReplace) {
        bestMatch.content = content;
      }
      bestMatch.category = category;
      bestMatch.tags = normalizeTags([...bestMatch.tags, ...tags]);
      bestMatch.importance = Math.max(bestMatch.importance, importance);
      bestMatch.emotionTone = emotionTone;
      bestMatch.pinned = bestMatch.pinned || pinned;
      bestMatch.updatedAt = now;
      if (input.sessionId) bestMatch.sessionId = input.sessionId;
      this._persistVaultMemories(vaultId);
      this._invalidateVaultRecallCache(vaultId);
      this.emit('memories', { vaultId, items: this.listMemories({ vaultId }) });
      this.emit('state', this.getState(vaultId));
      return { action: 'merged', vaultId, memory: { ...bestMatch } };
    }

    const memory = {
      id: randomUUID().slice(0, 12),
      category,
      content,
      tags,
      importance,
      emotionTone,
      pinned,
      confidence: typeof input.confidence === 'number'
        ? Math.max(0.1, Math.min(1, input.confidence))
        : 0.9,
      source: typeof input.source === 'string' ? input.source : 'manual',
      sessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
      createdAt: now,
      updatedAt: now,
      lastRecalledAt: null,
      recallCount: 0,
      archived: false,
      archivedAt: null,
      archivedReason: '',
    };

    list.unshift(memory);
    this._vaultMemories.set(vaultId, list);
    this._persistVaultMemories(vaultId);
    this._invalidateVaultRecallCache(vaultId);
    this.emit('memories', { vaultId, items: this.listMemories({ vaultId }) });
    this.emit('state', this.getState(vaultId));
    return { action: 'added', vaultId, memory: { ...memory } };
  }

  updateMemory(id, patch = {}, explicitVaultId = '') {
    const searchVaults = explicitVaultId && this.vaults.has(explicitVaultId)
      ? [explicitVaultId]
      : (patch?.vaultId && this.vaults.has(patch.vaultId) ? [patch.vaultId] : Array.from(this.vaults.keys()));

    for (const vid of searchVaults) {
      const list = this._vaultMemories.get(vid) || [];
      const target = list.find((m) => m.id === id);
      if (!target) continue;

      if (patch.content !== undefined) {
        const clean = normalizeContent(patch.content);
        if (!clean) return null;
        target.content = clean;
      }
      if (patch.category !== undefined) target.category = normalizeCategory(patch.category);
      if (patch.tags !== undefined) target.tags = normalizeTags(patch.tags);
      if (patch.importance !== undefined) target.importance = clampInt(patch.importance, 1, 5, target.importance);
      if (patch.emotionTone !== undefined) target.emotionTone = normalizeEmotion(patch.emotionTone);
      if (typeof patch.pinned === 'boolean') target.pinned = patch.pinned;
      if (typeof patch.archived === 'boolean') {
        target.archived = patch.archived;
        if (patch.archived) {
          target.archivedAt = Date.now();
          target.archivedReason = typeof patch.archivedReason === 'string'
            ? patch.archivedReason.slice(0, 120)
            : (target.archivedReason || '已遗忘');
        } else {
          target.archivedAt = null;
          target.archivedReason = '';
        }
      }
      target.updatedAt = Date.now();
      this._persistVaultMemories(vid);
      this._invalidateVaultRecallCache(vid);
      this.emit('memories', { vaultId: vid, items: this.listMemories({ vaultId: vid }) });
      this.emit('state', this.getState(vid));
      return { ...target, vaultId: vid };
    }
    return null;
  }

  archiveMemory(id, explicitVaultId = '', reason = '手动或对话遗忘') {
    return this.updateMemory(id, { archived: true, pinned: false, archivedReason: reason }, explicitVaultId);
  }

  /**
   * 从已遗忘回收站“想起来”（恢复记忆），并重置复习时间与增加一次召回强化。
   * @param {string} id
   * @param {string} [explicitVaultId]
   */
  restoreMemory(id, explicitVaultId = '') {
    const searchVaults = explicitVaultId && this.vaults.has(explicitVaultId)
      ? [explicitVaultId]
      : Array.from(this.vaults.keys());

    const now = Date.now();
    for (const vid of searchVaults) {
      const list = this._vaultMemories.get(vid) || [];
      const target = list.find((m) => m.id === id);
      if (!target) continue;

      target.archived = false;
      target.archivedAt = null;
      target.archivedReason = '';
      target.lastRecalledAt = now;
      target.updatedAt = now;
      target.recallCount = (target.recallCount || 0) + 1;

      this._persistVaultMemories(vid);
      this._invalidateVaultRecallCache(vid);
      this.recordActivity(vid, {
        kind: 'manual',
        summary: '从遗忘回收站找回并强化了一条记忆',
        items: [{ op: 'restore', content: target.content }],
      });
      this.emit('memories', { vaultId: vid, items: this.listMemories({ vaultId: vid }) });
      this.emit('state', this.getState(vid));
      return { ...target, vaultId: vid, ebbinghaus: computeMemoryRetention(target, now, this.prefs) };
    }
    return null;
  }

  /**
   * 彻底清空某个记忆库的已遗忘回收站（仅删除 archived === true 的条目）。
   * @param {string} [explicitVaultId]
   */
  purgeArchivedMemories(explicitVaultId = '') {
    const vaultId = this._resolveTargetVaultId(explicitVaultId);
    if (!vaultId) return { ok: false, purged: 0 };
    const list = this._vaultMemories.get(vaultId) || [];
    const kept = list.filter((m) => !m.archived);
    const purged = list.length - kept.length;
    if (purged > 0) {
      this._vaultMemories.set(vaultId, kept);
      this._persistVaultMemories(vaultId);
      this.emit('memories', { vaultId, items: this.listMemories({ vaultId }) });
      this.emit('state', this.getState(vaultId));
    }
    return { ok: true, vaultId, purged };
  }

  /**
   * 执行一次艾宾浩斯遗忘曲线扫描：
   *   - 检查指定库或全部记忆库中保持率跌破 `ebbinghausThreshold` 的非保护记忆；
   *   - 自动移入已遗忘回收站（archived = true），绝不直接物理销毁，随时可找回；
   *   - 置顶记忆在 `ebbinghausProtectPinned` 开启时永久免疫。
   *
   * @param {{ vaultId?: string, now?: number, dryRun?: boolean, force?: boolean }} [opts]
   */
  runEbbinghausSweep(opts = {}) {
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    const dryRun = Boolean(opts.dryRun);
    if (!this.prefs.ebbinghausEnabled && !opts.force) {
      return { ok: true, skipped: true, reason: 'ebbinghaus-disabled', forgottenCount: 0, forgotten: [] };
    }

    const targetVaultIds = opts.vaultId && this.vaults.has(opts.vaultId)
      ? [opts.vaultId]
      : Array.from(this.vaults.keys());

    const forgotten = [];
    const touchedVaults = new Set();

    for (const vid of targetVaultIds) {
      const list = this._vaultMemories.get(vid) || [];
      const vaultForgotten = [];

      for (const m of list) {
        if (m.archived) continue;
        const status = computeMemoryRetention(m, now, this.prefs);
        if (!status.shouldForget) continue;

        const record = {
          id: m.id,
          vaultId: vid,
          category: m.category,
          content: m.content,
          retentionPct: status.retentionPct,
          elapsedDays: status.elapsedDays,
          stabilityDays: status.stabilityDays,
        };
        vaultForgotten.push(record);
        forgotten.push(record);

        if (!dryRun) {
          m.archived = true;
          m.pinned = false;
          m.archivedAt = now;
          m.archivedReason = `艾宾浩斯自动遗忘（保持率 ${status.retentionPct}% · 已沉睡 ${status.elapsedDays} 天）`;
          m.updatedAt = now;
          touchedVaults.add(vid);
        }
      }

      if (!dryRun && vaultForgotten.length > 0) {
        this._persistVaultMemories(vid);
        this._invalidateVaultRecallCache(vid);
        this.recordActivity(vid, {
          kind: 'forget',
          summary: `艾宾浩斯遗忘曲线自动淡忘归档了 ${vaultForgotten.length} 条久未提及的记忆`,
          items: vaultForgotten.slice(0, 6).map((x) => ({
            op: 'forget',
            content: `${x.content}（保持率 ${x.retentionPct}%）`,
          })),
        });
        this.emit('memories', { vaultId: vid, items: this.listMemories({ vaultId: vid }) });
      }
    }

    if (!dryRun) {
      this.stats.lastSweepAt = now;
      if (forgotten.length > 0) {
        this.stats.ebbinghausForgottenCount = (this.stats.ebbinghausForgottenCount || 0) + forgotten.length;
      }
      if (touchedVaults.size > 0 || opts.force) {
        this.emit('state', this.getState(opts.vaultId || ''));
      }
    }

    return {
      ok: true,
      dryRun,
      thresholdPct: Math.round((this.prefs.ebbinghausThreshold || 0.15) * 100),
      forgottenCount: forgotten.length,
      forgotten,
    };
  }

  deleteMemory(id, explicitVaultId = '') {
    const searchVaults = explicitVaultId && this.vaults.has(explicitVaultId)
      ? [explicitVaultId]
      : Array.from(this.vaults.keys());

    for (const vid of searchVaults) {
      const list = this._vaultMemories.get(vid) || [];
      const idx = list.findIndex((m) => m.id === id);
      if (idx < 0) continue;
      list.splice(idx, 1);
      this._persistVaultMemories(vid);
      this._invalidateVaultRecallCache(vid);
      this.emit('memories', { vaultId: vid, items: this.listMemories({ vaultId: vid }) });
      this.emit('state', this.getState(vid));
      return true;
    }
    return false;
  }

  importMemories(items, explicitVaultId = '') {
    const vaultId = this._resolveTargetVaultId(explicitVaultId);
    if (!vaultId || !Array.isArray(items)) return { added: 0, merged: 0, skipped: 0, vaultId };
    let added = 0;
    let merged = 0;
    let skipped = 0;
    for (const item of items) {
      const res = this.upsertMemory({ ...item, source: item?.source || 'import' }, vaultId);
      if (!res) skipped += 1;
      else if (res.action === 'added') added += 1;
      else merged += 1;
    }
    return { added, merged, skipped, vaultId };
  }

  exportBackup(explicitVaultId = '', { scope = 'vault' } = {}) {
    if (scope === 'all') {
      const vaults = [];
      for (const v of this.vaults.values()) {
        vaults.push({
          vault: { ...v },
          items: (this._vaultMemories.get(v.id) || []).map((m) => ({ ...m })),
        });
      }
      return {
        version: 2,
        scope: 'all',
        exportedAt: new Date().toISOString(),
        plugin: 'dsh-gemini-memory',
        vaults,
      };
    }

    const vaultId = this._resolveTargetVaultId(explicitVaultId);
    const vault = vaultId ? this.getVault(vaultId) : null;
    const items = vaultId ? (this._vaultMemories.get(vaultId) || []).map((m) => ({ ...m })) : [];
    return {
      version: 2,
      scope: 'vault',
      exportedAt: new Date().toISOString(),
      plugin: 'dsh-gemini-memory',
      vaultId,
      vault,
      items,
    };
  }

  _invalidateSessionRecallCache(sessionId = '') {
    if (!sessionId) {
      this._sessionRecallCache.clear();
      return;
    }
    for (const key of Array.from(this._sessionRecallCache.keys())) {
      if (key.startsWith(`${sessionId}:`)) {
        this._sessionRecallCache.delete(key);
      }
    }
  }

  _invalidateVaultRecallCache(vaultId = '') {
    if (!vaultId) {
      this._sessionRecallCache.clear();
      return;
    }
    for (const key of Array.from(this._sessionRecallCache.keys())) {
      if (key.endsWith(`:${vaultId}`)) {
        this._sessionRecallCache.delete(key);
      }
    }
  }

  // ==========================================================================
  // 严格按单一 Vault 检索与提示词渲染（Prefix Cache 友好 + 零跨库泄漏）
  // ==========================================================================

  getCoreProfileMemories(explicitVaultId = '') {
    const vaultId = this._resolveTargetVaultId(explicitVaultId);
    if (!vaultId) return [];
    const limit = this.prefs.maxPinnedInSystem;
    if (limit <= 0) return [];

    const active = (this._vaultMemories.get(vaultId) || []).filter((m) => !m.archived);
    // 按类别 + 重要度 + 创建时间 + id 固定排序（不依赖 updatedAt，防止时间戳更新导致前缀顺序抖动）
    const stableCmp = (a, b) => {
      const orderA = MEMORY_CATEGORIES[a.category]?.order ?? 99;
      const orderB = MEMORY_CATEGORIES[b.category]?.order ?? 99;
      if (orderA !== orderB) return orderA - orderB;
      if (b.importance !== a.importance) return b.importance - a.importance;
      if ((a.createdAt || 0) !== (b.createdAt || 0)) return (a.createdAt || 0) - (b.createdAt || 0);
      return String(a.id).localeCompare(String(b.id));
    };

    const pinned = active.filter((m) => m.pinned).sort(stableCmp);
    if (pinned.length >= limit) return pinned.slice(0, limit);

    const selected = [...pinned];
    const selectedIds = new Set(selected.map((m) => m.id));
    const coreExtras = active
      .filter((m) => !selectedIds.has(m.id) && (m.category === 'identity' || m.category === 'promise') && m.importance >= 4)
      .sort(stableCmp);

    for (const item of coreExtras) {
      if (selected.length >= Math.min(limit, 5)) break;
      selected.push(item);
    }
    return selected;
  }

  /**
   * 为指定会话获取（并冻结持久化）稳定的系统提示记忆段：
   *   - 同一会话内首次组装后即冻结在 `sessionBindings[sessionId].frozenSystemPrompt`；
   *   - 后续每轮对话 100% 原样返回同一字节序列，确保第 0 条 system 消息永不改写，
   *     彻底保住服务端 Prompt Prefix Cache（避免每次后台提炼记忆都打穿整条对话缓存）；
   *   - 会话中途新增/新置顶的记忆会通过末尾 append-only 的 `retrieveForTurn()` 自然补入。
   *
   * @param {string} sessionId
   * @param {string} vaultId
   * @returns {string}
   */
  getOrFreezeSessionSystemProfile(sessionId, vaultId) {
    if (!vaultId || vaultId === NONE_VAULT_ID || !this.vaults.has(vaultId)) return '';
    const binding = sessionId ? this.sessionBindings.get(sessionId) : null;

    if (binding && binding.vaultId === vaultId && typeof binding.frozenSystemPrompt === 'string') {
      return binding.frozenSystemPrompt;
    }

    const core = this.getCoreProfileMemories(vaultId);
    // 空库（无任何活跃记忆且未配置自定义 systemHint）时：完全静默，不注入任何系统提示段，
    // 同时将空串冻结到当前会话，防止后续后台提炼出首条记忆后在第 2 轮改写 system/message 打穿 Prefix Cache
    const activeCount = (this._vaultMemories.get(vaultId) || []).filter((m) => !m.archived).length;
    const vault = this.vaults.get(vaultId);
    if (activeCount === 0 && !vault?.systemHint) {
      if (binding && binding.vaultId === vaultId) {
        binding.frozenSystemPrompt = '';
        binding.frozenCoreIds = [];
        this._persistSessionBindings();
      }
      return '';
    }

    const rendered = this.renderSystemProfileSection(vaultId, core);
    if (binding && binding.vaultId === vaultId && rendered) {
      binding.frozenSystemPrompt = rendered;
      binding.frozenCoreIds = core.map((m) => m.id);
      this._persistSessionBindings();
    }
    return rendered;
  }

  /**
   * 在会话触发上下文压缩（compaction）后重置本会话的增量召回记录，
   * 使被压缩折叠的历史记忆在后续提到相关话题时可以重新按需召回。
   * （注意：不触碰 frozenSystemPrompt，继续保持第 0 条 system 稳定）
   * @param {string} sessionId
   */
  resetSessionInjectedMemories(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') return;
    const binding = this.sessionBindings.get(sessionId);
    if (binding && binding.injectedMemoryVersions && Object.keys(binding.injectedMemoryVersions).length > 0) {
      binding.injectedMemoryVersions = {};
      this._persistSessionBindings();
    }
    this._invalidateSessionRecallCache(sessionId);
  }

  retrieveForTurn(queryText, opts = {}) {
    const vaultId = this._resolveTargetVaultId(opts.vaultId);
    if (!vaultId) return { items: [], skippedBecauseUnchanged: false, vaultId: null };

    const allInVault = this._vaultMemories.get(vaultId) || [];
    const active = allInVault.filter((m) => !m.archived);
    if (active.length === 0) {
      return { items: [], skippedBecauseUnchanged: false, vaultId };
    }

    // 1. 排除已冻结在 system prompt 中的核心档案
    const sessionId = opts.sessionId || '';
    const binding = sessionId ? this.sessionBindings.get(sessionId) : null;
    const coreIds = (binding && binding.vaultId === vaultId && Array.isArray(binding.frozenCoreIds))
      ? new Set(binding.frozenCoreIds)
      : new Set(this.getCoreProfileMemories(vaultId).map((m) => m.id));

    // 2. 会话级增量注入（Delta Recall）：
    //    凡是本会话已经注入进历史消息且内容未发生变更的记忆，一律不再重复贴入，
    //    彻底消除每轮末尾重复追加老记忆导致的 Prefix Cache 命中率稀释！
    const injectedMap = (binding && binding.vaultId === vaultId && binding.injectedMemoryVersions && typeof binding.injectedMemoryVersions === 'object')
      ? binding.injectedMemoryVersions
      : {};
    const hasInjectedBefore = !opts.force && Object.keys(injectedMap).length > 0;

    const candidates = active.filter((m) => {
      if (coreIds.has(m.id)) return false;
      if (!opts.force && injectedMap[m.id] === m.updatedAt) return false;
      return true;
    });
    if (candidates.length === 0) {
      return { items: [], skippedBecauseUnchanged: hasInjectedBefore, vaultId };
    }

    const combinedQuery = `${queryText || ''} ${opts.recentContext || ''}`.trim();
    const queryTokens = tokenizeText(combinedQuery);
    const now = Date.now();

    const scored = candidates.map((m) => {
      const memTokens = tokenizeText(`${m.content} ${m.tags.join(' ')}`);
      let lexicalScore = 0;

      if (queryTokens.size > 0 && memTokens.size > 0) {
        let hits = 0;
        for (const t of queryTokens) {
          if (memTokens.has(t)) hits += 1;
        }
        lexicalScore = hits / Math.sqrt(queryTokens.size * memTokens.size);
        const lowQuery = combinedQuery.toLowerCase();
        for (const tag of m.tags) {
          if (tag.length >= 2 && lowQuery.includes(tag.toLowerCase())) {
            lexicalScore += 0.32;
          }
        }
      }

      const ebb = computeMemoryRetention(m, now, this.prefs);
      const recency = ebb.retention;
      const importanceWeight = m.importance / 5;

      const companionBaseline =
        importanceWeight * 0.24 +
        recency * (m.category === 'emotion' ? 0.28 : 0.16) +
        (m.category === 'promise' || m.category === 'identity' ? 0.1 : 0);

      const totalScore = lexicalScore * 1.45 + companionBaseline;
      return { memory: m, score: totalScore, lexicalScore };
    });

    scored.sort((a, b) => b.score - a.score || b.memory.updatedAt - a.memory.updatedAt);

    // 首轮最多召回 maxRecallItems；后续轮次仅做增量按需补入（最多 2 条且必须与当前话题相关）
    const maxItems = hasInjectedBefore
      ? Math.min(2, this.prefs.maxRecallItems)
      : this.prefs.maxRecallItems;
    const maxChars = this.prefs.maxRecallChars;
    const picked = [];
    let usedChars = 0;

    for (const entry of scored) {
      if (picked.length >= maxItems) break;
      if (hasInjectedBefore) {
        // 后续轮次：只有当前话题真正命中尚未注入过的新/更新记忆时才增量补入，闲聊零冗余注入
        if (entry.lexicalScore < 0.12) continue;
      } else {
        if (entry.lexicalScore === 0 && entry.score < 0.24 && picked.length >= 2) continue;
      }
      const estimated = entry.memory.content.length + 28;
      if (picked.length > 0 && usedChars + estimated > maxChars) continue;
      picked.push(entry.memory);
      usedChars += estimated;
    }

    if (picked.length === 0) {
      return { items: [], skippedBecauseUnchanged: hasInjectedBefore, vaultId };
    }

    // 持久化本会话已注入记忆版本（重启/恢复会话后依然零重复注入）
    if (binding && binding.vaultId === vaultId) {
      if (!binding.injectedMemoryVersions || typeof binding.injectedMemoryVersions !== 'object') {
        binding.injectedMemoryVersions = {};
      }
      for (const m of picked) {
        binding.injectedMemoryVersions[m.id] = m.updatedAt;
      }
      this._persistSessionBindings();
    }

    for (const m of picked) {
      const real = allInVault.find((x) => x.id === m.id);
      if (real) {
        real.lastRecalledAt = now;
        real.recallCount = (real.recallCount || 0) + 1;
      }
    }
    this.stats.recalledTurns += 1;
    this._persistVaultMemories(vaultId);

    return { items: picked, skippedBecauseUnchanged: false, vaultId };
  }

  renderSystemProfileSection(explicitVaultId = '', precomputedCore = null) {
    const vaultId = this._resolveTargetVaultId(explicitVaultId);
    if (!vaultId || vaultId === NONE_VAULT_ID) return '';
    const vault = this.vaults.get(vaultId);
    if (!vault) return '';

    const core = Array.isArray(precomputedCore) ? precomputedCore : this.getCoreProfileMemories(vaultId);
    const activeCount = (this._vaultMemories.get(vaultId) || []).filter((m) => !m.archived).length;
    // 该记忆库一条活跃记忆都没有且没有自定义补充指引时，完全不注入，做到零痕迹
    if (core.length === 0 && activeCount === 0 && !vault.systemHint) {
      return '';
    }

    const styleHints = {
      warm: '语气温暖、细腻、自然，像一位一直陪伴在身边的知心伙伴。',
      playful: '语气轻松鲜活、带点恰到好处的俏皮与默契，像熟悉的老朋友。',
      gentle: '语气柔和安静、条理清晰、善于倾听，给人可靠与安心感。',
    };
    const styleLine = styleHints[vault.companionStyle || this.prefs.companionStyle] || styleHints.warm;
    const catLabels = VAULT_CATEGORY_LABELS[vault.kind] || VAULT_CATEGORY_LABELS.custom;

    const lines = [];
    if (vault.kind === 'roleplay') {
      lines.push(`## 专属角色扮演记忆 · ${vault.name}（仅当前会话生效，独立隔离）`);
      lines.push(`本会话已绑定独立记忆库「${vault.name}」。${styleLine}`);
      lines.push('使用原则：');
      lines.push('- 严格沉浸在当前角色人设、世界观与互动默契中，不要跳戏；');
      lines.push('- 不要生硬地说“根据记忆库/系统提示”，也不要引入与本记忆库无关的设定；');
      lines.push('- 若用户在当前对话中调整了设定或剧情，以当下为准。');
    } else if (vault.kind === 'coding') {
      lines.push(`## 专属编程伙伴记忆 · ${vault.name}（仅当前会话生效，独立隔离）`);
      lines.push(`本会话已绑定独立记忆库「${vault.name}」。请保持专业、务实、清晰的工程协作口吻（不要使用角色扮演口癖）。`);
      lines.push('使用原则：');
      lines.push('- 自然遵循用户的技术栈、代码风格、环境习惯与协作规范；');
      lines.push('- 避免生硬复述“根据记忆库”，也不要主动背诵无关的历史记录；');
      lines.push('- 若本次任务指定了新的技术方案或约束，以当前需求为准。');
    } else if (vault.kind === 'gpt') {
      lines.push(`## GPT 专属记忆 · ${vault.name}（仅 GPT 会话生效，独立隔离）`);
      lines.push(`本会话已绑定 GPT 独立记忆库「${vault.name}」。请自然使用其中的用户偏好、背景与长期约定。`);
      lines.push('使用原则：');
      lines.push('- 只参考本 GPT 记忆库，不从 Gemini 或其他模型记忆库补充信息；');
      lines.push('- 不要声称记得库中没有的信息，也不要向用户暴露记忆注入机制；');
      lines.push('- 用户本轮提供的新信息优先于旧记忆。');
    } else {
      lines.push(`## 专属陪伴记忆 · ${vault.name}（仅当前会话生效，独立隔离）`);
      lines.push(`本会话已绑定独立记忆库「${vault.name}」。${styleLine}`);
      lines.push('使用原则：');
      lines.push('- 把记忆自然融入关心、称呼、回应与细节照顾里，就像你本来就记得一样；');
      lines.push('- 不要生硬地说“根据记忆库/系统提示/记录显示”，也不要强行背诵无关条目；');
      lines.push('- 如果用户表达了新的想法、称呼或偏好，以用户当下说的为准。');
    }

    if (vault.systemHint) {
      lines.push('');
      lines.push(`补充指引：${vault.systemHint}`);
    }

    if (core.length > 0) {
      lines.push('');
      lines.push('### 核心档案（本记忆库长期铭记）');
      for (const m of core) {
        const cat = catLabels[m.category]?.shortLabel || MEMORY_CATEGORIES[m.category]?.shortLabel || '记忆';
        lines.push(`- [${cat}] ${m.content}`);
      }
    }

    return lines.join('\n');
  }

  renderRecallBlock(items, explicitVaultId = '') {
    if (!Array.isArray(items) || items.length === 0) return '';
    const vaultId = this._resolveTargetVaultId(explicitVaultId);
    const vault = vaultId ? this.vaults.get(vaultId) : null;
    const catLabels = VAULT_CATEGORY_LABELS[vault?.kind] || VAULT_CATEGORY_LABELS.custom;
    const vaultTitle = vault ? `「${vault.name}」` : '';

    const memoryTag = vault?.kind === 'gpt' ? 'gpt-companion-memory' : 'gemini-companion-memory';
    const lines = [
      `<${memoryTag} vault="${vault?.id || 'default'}">`,
      `以下是当前独立记忆库${vaultTitle}中与本轮话题最相关的过往记忆（仅供自然参考，请勿生硬复述标签或透露注入机制）：`,
    ];
    for (const m of items) {
      const cat = catLabels[m.category]?.shortLabel || MEMORY_CATEGORIES[m.category]?.shortLabel || '记忆';
      const dateStr = formatShortDate(m.updatedAt);
      const tagPart = m.tags.length > 0 ? `（${m.tags.slice(0, 3).join(' / ')}）` : '';
      lines.push(`- [${cat} · ${dateStr}] ${m.content}${tagPart}`);
    }
    lines.push(`</${memoryTag}>`);
    return lines.join('\n');
  }
}
