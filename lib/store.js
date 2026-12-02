/**
 * dsh-gemini-memory —— 陪伴型长期记忆存储、检索与渲染引擎
 *
 * 特性：
 *   - 零外部依赖（纯 Node.js 内置模块 + 原子写盘，防止异常断电损坏记忆库）。
 *   - 针对中文陪伴场景定制的 6 类记忆模型：
 *       identity(称呼身份) / preference(喜好雷区) / emotion(情绪近况) /
 *       promise(约定关系) / moment(共同经历) / life(生活日常)
 *   - CJK 二元分词 + 关键词/标签匹配 + 情感重要度 + 分类差异化时间衰减的混合召回算法。
 *   - 写入自动去重、相似记忆合并、按意图遗忘（归档/删除）以及活动轨迹记录。
 */
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_FILTER_PREFS, normalizeStringList } from './filter.js';

export const MEMORY_CATEGORIES = Object.freeze({
  identity: {
    id: 'identity',
    label: '称呼与身份',
    shortLabel: '身份',
    halfLifeDays: 3650, // 几乎不衰减
    order: 1,
  },
  promise: {
    id: 'promise',
    label: '约定与默契',
    shortLabel: '约定',
    halfLifeDays: 1800,
    order: 2,
  },
  preference: {
    id: 'preference',
    label: '喜好与雷区',
    shortLabel: '喜好',
    halfLifeDays: 720,
    order: 3,
  },
  emotion: {
    id: 'emotion',
    label: '情绪与近况',
    shortLabel: '情绪',
    halfLifeDays: 21, // 近期心情权重更高，随时间温柔淡化
    order: 4,
  },
  moment: {
    id: 'moment',
    label: '共同经历与小梗',
    shortLabel: '经历',
    halfLifeDays: 365,
    order: 5,
  },
  life: {
    id: 'life',
    label: '生活日常',
    shortLabel: '日常',
    halfLifeDays: 90,
    order: 6,
  },
});

export const VALID_CATEGORIES = Object.keys(MEMORY_CATEGORIES);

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
  maxPinnedInSystem: 8,
  maxRecallItems: 6,
  maxRecallChars: 900,
  reinjectEveryTurns: 4,
  minTurnsBetweenExtracts: 1,
  extractorMode: 'auto', // 'endpoint' | 'auto' | 'custom' | 'heuristic'
  extractorProvider: '',
  extractorModel: '',
  extractorBaseURLs: [],
  extractorTimeoutMs: 25000,
  extractorMaxTokens: 1024,
  companionStyle: 'warm', // 'warm' | 'playful' | 'gentle'
});

const MAX_CONTENT_CHARS = 220;
const MAX_TAGS = 8;
const MAX_ACTIVITY_ITEMS = 80;
const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const ASCII_WORD_RE = /[a-z0-9][a-z0-9_+-]{1,}/gi;

const STOP_WORDS = new Set([
  '的', '了', '呢', '吗', '吧', '啊', '呀', '哦', '嗯', '哈', '嘿',
  '我', '你', '他', '她', '它', '们', '这', '那', '就', '都', '也',
  '还', '很', '太', '真', '好', '是', '在', '有', '和', '与', '跟',
  '一个', '一下', '一些', '什么', '怎么', '为什么', '可以', '能够', '今天', '现在',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'just', 'about',
]);

/**
 * 原子写 JSON 文件，防止中途写入失败破坏已有记忆库。
 * @param {string} filePath
 * @param {any} data
 */
function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, filePath);
}

/**
 * 安全读取 JSON 文件。
 * @param {string} filePath
 * @param {any} fallback
 */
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

/**
 * 将中英文混合文本切分为用于检索与去重的特征词集合（CJK 单字/二元组 + ASCII 词）。
 * @param {string} text
 * @returns {Set<string>}
 */
export function tokenizeText(text) {
  const tokens = new Set();
  if (typeof text !== 'string' || !text.trim()) return tokens;
  const cleaned = text.trim().toLowerCase();

  // 1. ASCII 词
  const asciiMatches = cleaned.match(ASCII_WORD_RE);
  if (asciiMatches) {
    for (const w of asciiMatches) {
      if (!STOP_WORDS.has(w)) tokens.add(w);
    }
  }

  // 2. 连续中文片段提取 2-gram 与关键单字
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
      // 对于短片段（2-4字）也保留整词，提升人名/称呼/爱好精确匹配度
      if (buf.length <= 4 && !STOP_WORDS.has(buf)) {
        tokens.add(buf);
      }
    }
    buf = '';
  };

  for (const ch of cleaned) {
    if (CJK_RE.test(ch)) {
      buf += ch;
    } else {
      flush();
    }
  }
  flush();
  return tokens;
}

/**
 * 计算两段文本的 Jaccard 相似度（用于去重与防膨胀）。
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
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
    if (key.includes('身份') || key.includes('称呼') || key === 'profile') return 'identity';
    if (key.includes('约定') || key.includes('关系') || key === 'bond') return 'promise';
    if (key.includes('喜') || key.includes('偏好') || key.includes('雷区') || key === 'like') return 'preference';
    if (key.includes('情') || key.includes('心情') || key === 'mood') return 'emotion';
    if (key.includes('经历') || key.includes('梗') || key === 'event') return 'moment';
  }
  return 'life';
}

function normalizeEmotion(tone) {
  if (typeof tone === 'string' && VALID_EMOTIONS.includes(tone.trim().toLowerCase())) {
    return tone.trim().toLowerCase();
  }
  return 'warm';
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
  if (patch.excludeProviders !== undefined) {
    merged.excludeProviders = normalizeStringList(patch.excludeProviders, DEFAULT_PREFS.excludeProviders);
  }
  if (patch.includeProviders !== undefined) {
    merged.includeProviders = normalizeStringList(patch.includeProviders, []);
  }
  if (patch.modelPatterns !== undefined) {
    const patterns = normalizeStringList(patch.modelPatterns, ['gemini']);
    merged.modelPatterns = patterns.length > 0 ? patterns : ['gemini'];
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

/**
 * 陪伴型记忆库核心类
 */
export class CompanionMemoryStore extends EventEmitter {
  /**
   * @param {object} [initialConfig]
   * @param {{ dataDir?: string, logger?: any }} [opts]
   */
  constructor(initialConfig = {}, opts = {}) {
    super();
    this.dataDir = opts.dataDir || initialConfig.dataDir || defaultDataDir();
    this.logger = opts.logger || null;
    this.memoriesFile = join(this.dataDir, 'memories.json');
    this.prefsFile = join(this.dataDir, 'prefs.json');
    this.secretFile = join(this.dataDir, 'secret.json');
    this.activityFile = join(this.dataDir, 'activity.json');

    const configDefaults = mergePrefs(DEFAULT_PREFS, initialConfig || {});
    const savedPrefs = safeReadJson(this.prefsFile, null);
    this.prefs = savedPrefs && typeof savedPrefs === 'object'
      ? mergePrefs(configDefaults, savedPrefs)
      : configDefaults;

    const savedSecret = safeReadJson(this.secretFile, null);
    this._extractorApiKey = typeof savedSecret?.extractorApiKey === 'string'
      ? savedSecret.extractorApiKey.trim()
      : '';

    const loadedMemories = safeReadJson(this.memoriesFile, { version: 1, items: [] });
    this.memories = Array.isArray(loadedMemories?.items)
      ? loadedMemories.items.map((item) => this._hydrateMemory(item)).filter(Boolean)
      : [];

    const loadedActivity = safeReadJson(this.activityFile, { items: [] });
    this.activity = Array.isArray(loadedActivity?.items)
      ? loadedActivity.items.slice(0, MAX_ACTIVITY_ITEMS)
      : [];

    this.stats = {
      recalledTurns: 0,
      extractedTurns: 0,
      skippedNonGeminiCount: 0,
      lastRouteSeen: null,
      lastExtractionAt: null,
      lastExtractionError: null,
    };

    // 每个 session 的最近注入指纹，防止连续对话重复刷同一批记忆
    this._sessionRecallCache = new Map();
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
    };
  }

  _persistMemories() {
    try {
      atomicWriteJson(this.memoriesFile, {
        version: 1,
        updatedAt: Date.now(),
        items: this.memories,
      });
    } catch (err) {
      this.logger?.warn?.('[gemini-memory] failed to persist memories:', err);
    }
  }

  _persistPrefs() {
    try {
      atomicWriteJson(this.prefsFile, this.prefs);
    } catch (err) {
      this.logger?.warn?.('[gemini-memory] failed to persist prefs:', err);
    }
  }

  _persistActivity() {
    try {
      atomicWriteJson(this.activityFile, {
        updatedAt: Date.now(),
        items: this.activity.slice(0, MAX_ACTIVITY_ITEMS),
      });
    } catch {
      /* 活动日志落盘失败不影响主流程 */
    }
  }

  recordActivity(entry) {
    const item = {
      id: randomUUID().slice(0, 10),
      time: Date.now(),
      ...entry,
    };
    this.activity.unshift(item);
    if (this.activity.length > MAX_ACTIVITY_ITEMS) {
      this.activity.length = MAX_ACTIVITY_ITEMS;
    }
    this._persistActivity();
    this.emit('activity', item);
    return item;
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

  recordMatchedGemini(route, reason) {
    this.stats.lastRouteSeen = {
      provider: route?.provider || '',
      model: route?.model || '',
      matched: true,
      reason,
      time: Date.now(),
    };
    this.emit('state', this.getState());
  }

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
    const masked = key.length > 12
      ? `${key.slice(0, 6)}***${key.slice(-4)}`
      : `${key.slice(0, 2)}***`;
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
    this.prefs = mergePrefs(this.prefs, patch);
    this._persistPrefs();
    this.emit('state', this.getState());
    return { ...this.prefs };
  }

  getState() {
    const active = this.memories.filter((m) => !m.archived);
    const pinnedCount = active.filter((m) => m.pinned).length;
    const byCategory = {};
    for (const cat of VALID_CATEGORIES) byCategory[cat] = 0;
    for (const m of active) byCategory[m.category] = (byCategory[m.category] || 0) + 1;

    return {
      prefs: { ...this.prefs },
      extractorSecret: this.getExtractorKeyMeta(),
      counts: {
        total: active.length,
        archived: this.memories.length - active.length,
        pinned: pinnedCount,
        byCategory,
      },
      categories: MEMORY_CATEGORIES,
      stats: { ...this.stats },
      dataDir: this.dataDir,
    };
  }

  /**
   * 查询记忆列表（供 Web GUI 与调试接口使用）。
   * @param {{ q?: string, category?: string, includeArchived?: boolean, pinnedOnly?: boolean }} [opts]
   */
  listMemories(opts = {}) {
    const q = typeof opts.q === 'string' ? opts.q.trim().toLowerCase() : '';
    const category = typeof opts.category === 'string' ? opts.category.trim().toLowerCase() : '';
    const includeArchived = Boolean(opts.includeArchived);
    const pinnedOnly = Boolean(opts.pinnedOnly);

    const list = this.memories.filter((m) => {
      if (!includeArchived && m.archived) return false;
      if (pinnedOnly && !m.pinned) return false;
      if (category && category !== 'all' && m.category !== category) return false;
      if (q) {
        const hay = `${m.content} ${m.tags.join(' ')} ${MEMORY_CATEGORIES[m.category]?.label || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (b.importance !== a.importance) return b.importance - a.importance;
      return b.updatedAt - a.updatedAt;
    });
  }

  /**
   * 智能新增或去重更新一条记忆。
   * @param {object} input
   * @returns {{ action: 'added' | 'merged', memory: object } | null}
   */
  upsertMemory(input) {
    const content = normalizeContent(input?.content);
    if (!content || content.length < 2) return null;

    const category = normalizeCategory(input.category);
    const tags = normalizeTags(input.tags);
    const importance = clampInt(input.importance, 1, 5, category === 'identity' || category === 'promise' ? 4 : 3);
    const emotionTone = normalizeEmotion(input.emotionTone);
    const pinned = typeof input.pinned === 'boolean'
      ? input.pinned
      : (category === 'identity' && importance >= 5);
    const now = Date.now();

    // 查找是否已有高度相似的活跃记忆
    let bestMatch = null;
    let bestSim = 0;
    for (const existing of this.memories) {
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
      // 若新表述更丰富或信息更新，则替换为新表述并合并标签与更高权重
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
      this._persistMemories();
      this._invalidateSessionRecallCache();
      this.emit('memories', this.listMemories());
      this.emit('state', this.getState());
      return { action: 'merged', memory: { ...bestMatch } };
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
    };

    this.memories.unshift(memory);
    this._persistMemories();
    this._invalidateSessionRecallCache();
    this.emit('memories', this.listMemories());
    this.emit('state', this.getState());
    return { action: 'added', memory: { ...memory } };
  }

  /**
   * 按 ID 更新已有记忆。
   * @param {string} id
   * @param {object} patch
   */
  updateMemory(id, patch = {}) {
    const target = this.memories.find((m) => m.id === id);
    if (!target) return null;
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
    if (typeof patch.archived === 'boolean') target.archived = patch.archived;
    target.updatedAt = Date.now();
    this._persistMemories();
    this._invalidateSessionRecallCache();
    this.emit('memories', this.listMemories());
    this.emit('state', this.getState());
    return { ...target };
  }

  /**
   * 遗忘（软归档）一条记忆，用于全自动提取识别到用户要求忘记或信息过时。
   * @param {string} id
   */
  archiveMemory(id) {
    return this.updateMemory(id, { archived: true, pinned: false });
  }

  /**
   * 永久删除一条记忆。
   * @param {string} id
   */
  deleteMemory(id) {
    const idx = this.memories.findIndex((m) => m.id === id);
    if (idx < 0) return false;
    this.memories.splice(idx, 1);
    this._persistMemories();
    this._invalidateSessionRecallCache();
    this.emit('memories', this.listMemories());
    this.emit('state', this.getState());
    return true;
  }

  /**
   * 批量导入 JSON 记忆（自动去重合并）。
   * @param {Array<object>} items
   */
  importMemories(items) {
    if (!Array.isArray(items)) return { added: 0, merged: 0, skipped: 0 };
    let added = 0;
    let merged = 0;
    let skipped = 0;
    for (const item of items) {
      const res = this.upsertMemory({
        ...item,
        source: item?.source || 'import',
      });
      if (!res) skipped += 1;
      else if (res.action === 'added') added += 1;
      else merged += 1;
    }
    return { added, merged, skipped };
  }

  exportBackup() {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      plugin: 'dsh-gemini-memory',
      items: this.memories.map((m) => ({ ...m })),
    };
  }

  _invalidateSessionRecallCache() {
    this._sessionRecallCache.clear();
  }

  /**
   * 获取将放入 Gemini system prompt 的置顶/核心陪伴记忆。
   * @returns {Array<object>}
   */
  getCoreProfileMemories() {
    const limit = this.prefs.maxPinnedInSystem;
    if (limit <= 0) return [];
    const active = this.memories.filter((m) => !m.archived);
    const pinned = active
      .filter((m) => m.pinned)
      .sort((a, b) => {
        const orderA = MEMORY_CATEGORIES[a.category]?.order ?? 99;
        const orderB = MEMORY_CATEGORIES[b.category]?.order ?? 99;
        return orderA - orderB || b.importance - a.importance || b.updatedAt - a.updatedAt;
      });

    if (pinned.length >= limit) {
      return pinned.slice(0, limit);
    }

    // 若置顶较少，自动补入最高重要度的 identity / promise 核心条目，让 Gemini 始终记得称呼与约定
    const selected = [...pinned];
    const selectedIds = new Set(selected.map((m) => m.id));
    const coreExtras = active
      .filter((m) => !selectedIds.has(m.id) && (m.category === 'identity' || m.category === 'promise') && m.importance >= 4)
      .sort((a, b) => b.importance - a.importance || b.updatedAt - a.updatedAt);

    for (const item of coreExtras) {
      if (selected.length >= Math.min(limit, 5)) break;
      selected.push(item);
    }
    return selected;
  }

  /**
   * 按当前用户输入与近期语境，智能检索最相关的陪伴记忆（排除已在 system prompt 中的核心条目）。
   *
   * @param {string} queryText
   * @param {{ sessionId?: string, turn?: number, recentContext?: string, force?: boolean }} [opts]
   * @returns {{ items: Array<object>, skippedBecauseUnchanged: boolean }}
   */
  retrieveForTurn(queryText, opts = {}) {
    const active = this.memories.filter((m) => !m.archived);
    if (active.length === 0) {
      return { items: [], skippedBecauseUnchanged: false };
    }

    const coreIds = new Set(this.getCoreProfileMemories().map((m) => m.id));
    const candidates = active.filter((m) => !coreIds.has(m.id));
    if (candidates.length === 0) {
      return { items: [], skippedBecauseUnchanged: false };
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
        // 标签精确命中额外加权
        const lowQuery = combinedQuery.toLowerCase();
        for (const tag of m.tags) {
          if (tag.length >= 2 && lowQuery.includes(tag.toLowerCase())) {
            lexicalScore += 0.32;
          }
        }
      }

      // 时间衰减（情绪/日常衰减更快，喜好/经历/约定更持久）
      const halfLifeDays = MEMORY_CATEGORIES[m.category]?.halfLifeDays ?? 120;
      const ageDays = Math.max(0, (now - m.updatedAt) / 86_400_000);
      const recency = Math.exp((-Math.LN2 * ageDays) / halfLifeDays);

      // 重要度权重 (0.2 ~ 1.0)
      const importanceWeight = m.importance / 5;

      // 陪伴基线分：即使本轮是闲聊（无明确关键词命中），也温和召回近期情绪与高重要度记忆
      const companionBaseline =
        importanceWeight * 0.24 +
        recency * (m.category === 'emotion' ? 0.26 : 0.14) +
        (m.category === 'promise' || m.category === 'identity' ? 0.1 : 0);

      const totalScore = lexicalScore * 1.45 + companionBaseline;
      return { memory: m, score: totalScore, lexicalScore };
    });

    scored.sort((a, b) => b.score - a.score || b.memory.updatedAt - a.memory.updatedAt);

    const maxItems = this.prefs.maxRecallItems;
    const maxChars = this.prefs.maxRecallChars;
    const picked = [];
    let usedChars = 0;

    for (const entry of scored) {
      if (picked.length >= maxItems) break;
      // 过滤掉既不相关又重要度很低且很旧的噪音
      if (entry.lexicalScore === 0 && entry.score < 0.24 && picked.length >= 2) continue;
      const estimated = entry.memory.content.length + 28;
      if (picked.length > 0 && usedChars + estimated > maxChars) continue;
      picked.push(entry.memory);
      usedChars += estimated;
    }

    if (picked.length === 0) {
      return { items: [], skippedBecauseUnchanged: false };
    }

    // 检查本会话是否刚刚注入过完全相同的记忆集合
    const sessionId = opts.sessionId || '';
    const turn = Number.isFinite(opts.turn) ? opts.turn : 0;
    const fingerprint = picked.map((m) => `${m.id}:${m.updatedAt}`).join('|');

    if (sessionId && !opts.force) {
      const prev = this._sessionRecallCache.get(sessionId);
      if (
        prev &&
        prev.fingerprint === fingerprint &&
        turn > 0 &&
        prev.turn > 0 &&
        turn - prev.turn < this.prefs.reinjectEveryTurns
      ) {
        return { items: [], skippedBecauseUnchanged: true };
      }
      this._sessionRecallCache.set(sessionId, { fingerprint, turn, time: now });
    }

    // 更新召回计数与时间
    for (const m of picked) {
      const real = this.memories.find((x) => x.id === m.id);
      if (real) {
        real.lastRecalledAt = now;
        real.recallCount = (real.recallCount || 0) + 1;
      }
    }
    this.stats.recalledTurns += 1;
    this._persistMemories();

    return { items: picked, skippedBecauseUnchanged: false };
  }

  /**
   * 渲染注入到原生 Gemini system prompt 的陪伴记忆核心段。
   * @returns {string}
   */
  renderSystemProfileSection() {
    const styleHints = {
      warm: '语气温暖、细腻、自然，像一位一直陪伴在身边的知心伙伴。',
      playful: '语气轻松鲜活、带点恰到好处的俏皮与默契，像熟悉的老朋友。',
      gentle: '语气柔和安静、善于共情倾听，给对方安全感与情绪承接。',
    };
    const styleLine = styleHints[this.prefs.companionStyle] || styleHints.warm;
    const core = this.getCoreProfileMemories();

    const lines = [
      '## 专属陪伴记忆（仅 Gemini 生效）',
      `你拥有与用户跨会话沉淀下来的长期陪伴记忆。${styleLine}`,
      '使用原则：',
      '- 把记忆自然融入关心、称呼、回应与细节照顾里，就像你本来就记得一样；',
      '- 不要生硬地说“根据记忆库/系统提示/记录显示”，也不要为了展示记忆而强行背诵无关条目；',
      '- 如果用户表达了新的想法、称呼或偏好，以用户当下说的为准。',
    ];

    if (core.length > 0) {
      lines.push('');
      lines.push('### 核心档案（长期铭记）');
      for (const m of core) {
        const cat = MEMORY_CATEGORIES[m.category]?.shortLabel || '记忆';
        lines.push(`- [${cat}] ${m.content}`);
      }
    }

    return lines.join('\n');
  }

  /**
   * 渲染在 agent/pre-step 中注入的相关陪伴记忆回忆块。
   * @param {Array<object>} items
   * @returns {string}
   */
  renderRecallBlock(items) {
    if (!Array.isArray(items) || items.length === 0) return '';
    const lines = [
      '<gemini-companion-memory>',
      '以下是与当前对话最相关的过往陪伴记忆（仅供你自然参考，请勿生硬复述标签或透露注入机制）：',
    ];
    for (const m of items) {
      const cat = MEMORY_CATEGORIES[m.category]?.shortLabel || '记忆';
      const dateStr = formatShortDate(m.updatedAt);
      const tagPart = m.tags.length > 0 ? `（${m.tags.slice(0, 3).join(' / ')}）` : '';
      lines.push(`- [${cat} · ${dateStr}] ${m.content}${tagPart}`);
    }
    lines.push('</gemini-companion-memory>');
    return lines.join('\n');
  }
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
