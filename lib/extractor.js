/**
 * dsh-gemini-memory —— 全自动后台记忆提炼器（严格按 Vault 隔离）
 *
 * 特点：
 *   1. 每个提炼任务显式绑定目标 `vaultId`，只读取该记忆库的已有记忆去重，也只写回该记忆库，
 *      绝不跨记忆库串味或污染。
 *   2. 根据记忆库类型（日常聊天 / 角色扮演 / 编程伙伴 / 自定义）自动切换专属提炼准则：
 *      - 日常聊天：称呼、喜好、心情、约定、共同经历、日常
 *      - 角色扮演：角色人设、世界观、专属暗号、剧情名场面、互动偏好
 *      - 编程伙伴：技术栈、代码风格、协作规范、项目上下文、踩坑经验（绝不编造情感或人设）
 *   3. 支持独立小模型节点（主备容灾，如 RelayCore gemini-3.5-flash-lite）、复用 DSH 原生 Gemini、
 *      自定义 DSH Provider/Model 以及本地中文规则兜底。
 */
import { NONE_VAULT_ID } from './store.js';

function buildExtractorSystemPrompt(vault) {
  const kind = vault?.kind || 'daily';
  const vaultName = vault?.name || '默认记忆库';

  let roleDesc = '';
  let categoryRules = '';
  let forbidExtra = '';

  if (kind === 'roleplay') {
    roleDesc = `你是「Gemini 角色扮演记忆整理师」，当前服务于独立记忆库「${vaultName}」。请从本轮角色扮演对话中提炼值得跨会话长期延续的人设、剧情与互动记忆。`;
    categoryRules = `1. 只记录与当前角色扮演世界观、人设和互动关系相关的长期/中期价值信息，分为 6 类：
   - identity：角色设定、外貌特征、性格特点、用户与角色的身份关系、专属称呼
   - promise：彼此的互动约定、专属暗号、口癖、互动默契
   - preference：用户喜欢的扮演风格、偏好桥段或明确讨厌的雷区
   - emotion：角色与用户之间重要的情感推进、心动或暖心时刻
   - moment：值得铭记的剧情节点、经典名场面、共同经历和小梗
   - life：世界观设定、常出现的道具/场景/配角等细节`;
    forbidExtra = '   - 不要记录与角色扮演无关的现实代码报错、临时工具操作或系统提示词；';
  } else if (kind === 'coding') {
    roleDesc = `你是「Gemini 编程伙伴记忆整理师」，当前服务于独立记忆库「${vaultName}」。请从本轮技术/编程对话中提炼值得长期记住的工程与开发偏好记忆。`;
    categoryRules = `1. 只记录与用户编程习惯、技术栈、工程协作和在研项目相关的长期/中期价值信息，分为 6 类：
   - identity：用户的开发背景、常用操作系统/IDE/终端环境、开发角色
   - promise：明确要求遵守的协作规范（例如代码注释语言、回复简洁度、提交规范、测试要求）
   - preference：偏好的编程语言、框架、包管理器、代码风格、架构取舍或明确排斥的做法
   - emotion：当前项目节奏或阶段性压力（仅在用户明确提到时简洁记录，不要过度发散）
   - moment：值得复用的重要踩坑经验、关键架构决策、已解决的疑难根因
   - life：长期在研的项目名称、目录结构、部署环境或核心依赖说明`;
    forbidExtra = '   - 严禁记录一次性报错堆栈、临时文件内容或角色扮演式情感描写，保持客观务实；';
  } else if (kind === 'gpt') {
    roleDesc = `你是「GPT 专属记忆整理师」，当前服务于独立记忆库「${vaultName}」。请从本轮 GPT 对话中提炼值得跨会话长期记住的用户背景、偏好与约定。`;
    categoryRules = `1. 只记录与用户本人相关的长期/中期价值信息，分为 6 类：
   - identity：称呼、昵称、用户希望被如何称呼、个人身份背景
   - promise：明确约定、互动偏好、用户要求遵守的规则
   - preference：稳定的喜好、雷区、工作和沟通习惯
   - emotion：用户明确表达的重要近期状态
   - moment：值得记住的共同经历或重要节点
   - life：学业、工作、项目、生活近况`;
    forbidExtra = '   - 不要把模型猜测当成事实；严禁记录一次性任务内容或其他模型的记忆；';
  } else {
    roleDesc = `你是「Gemini 专属陪伴记忆整理师」，当前服务于独立记忆库「${vaultName}」。请从用户与 Gemini 的本轮对话中提炼值得跨会话长期记住的陪伴类个人记忆。`;
    categoryRules = `1. 只记录与「用户本人及其与 Gemini 的陪伴关系」相关的长期/中期价值信息，分为 6 类：
   - identity：称呼、昵称、用户希望被如何称呼、生日、性格自述、个人身份背景
   - promise：彼此的约定、小暗号、互动偏好（例如喜欢温柔安慰、不喜欢说教）、专属称呼
   - preference：明确表达的喜好或雷区（爱吃/讨厌的食物、喜欢的作品/游戏/音乐、作息偏好、忌讳话题等）
   - emotion：当前或近期的真实情绪状态、开心事、烦恼/压力源、情感表达
   - moment：值得回味的共同经历、小梗、暖心瞬间、重要节点
   - life：生活日常、学业/项目/比赛近况、重要的人或宠物`;
    forbidExtra = '   - 严禁记录纯一次性工具操作、临时代码报错或通用百科问答；';
  }

  const customHint = vault?.extractHint ? `\n额外提取要求：${vault.extractHint}\n` : '';

  return `${roleDesc}

请严格遵守以下规则：
${categoryRules}
2. **严禁记录**：
${forbidExtra}
   - 敏感密钥、密码、API Key、Token、隐私证件号；
   - 无实质信息的纯寒暄（如单纯的“嗯”“好的”“在吗”）。如果没有值得记录的新内容，请返回 {"actions": []}！
3. 每条记忆必须简短、自然、信息密度高，控制在 15~90 字以内。pinned 字段请严格克制：绝大多数记忆请设为 false，**仅当涉及用户的长期称呼、核心角色人设或最重要且不可违背的铁律时才设为 true**。${customHint}
4. 对比下方提供的「本记忆库已有条目」：
   - 如果信息已经存在且无变化，不要重复 add；
   - 如果信息有补充或变更，使用 update 指向原 id；
   - 如果用户明确要求“忘掉某事”或某条旧记忆已过时/被推翻，使用 forget 指向原 id。
5. 只输出**纯 JSON 对象**，不要包含任何解释、前后缀或 Markdown 围栏，格式如下：
{
  "actions": [
    {
      "op": "add",
      "category": "identity|promise|preference|emotion|moment|life",
      "content": "简洁自然的中文记忆内容",
      "tags": ["关键词1", "关键词2"],
      "importance": 1到5的整数,
      "emotionTone": "warm|happy|tender|playful|vulnerable|neutral",
      "pinned": true或false
    },
    {
      "op": "update",
      "id": "已有记忆id",
      "category": "可选",
      "content": "更新后的完整中文记忆内容",
      "tags": ["关键词"],
      "importance": 4,
      "pinned": false
    },
    {
      "op": "forget",
      "id": "需要归档遗忘的已有记忆id",
      "reason": "简短原因"
    }
  ]
}`;
}

const SECRET_GUARD_RE = /\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9_]{12,}|github_pat_[a-z0-9_]{12,}|AKIA[0-9A-Z]{16})\b/i;

function containsSecret(text) {
  return typeof text === 'string' && SECRET_GUARD_RE.test(text);
}

export function parseExtractorJson(rawText) {
  if (typeof rawText !== 'string') return null;
  let text = rawText.trim();
  if (!text) return null;

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) text = fenceMatch[1].trim();

  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function extractHeuristicActions(userText, existingMemories = []) {
  if (typeof userText !== 'string') return [];
  const text = userText.trim();
  if (text.length < 3 || containsSecret(text)) return [];

  const actions = [];

  const forgetMatch = text.match(/(?:请|帮我)?(?:忘掉|忘记|删掉记忆|不要再?记(?:着|住)?)(?:关于)?[：:\s]*([^。！？!\n]{2,40})/);
  if (forgetMatch) {
    const targetPhrase = forgetMatch[1].trim();
    for (const mem of existingMemories) {
      if (mem.archived) continue;
      if (mem.content.includes(targetPhrase) || targetPhrase.includes(mem.content.slice(0, 8))) {
        actions.push({
          op: 'forget',
          id: mem.id,
          reason: `用户要求忘掉：${targetPhrase}`,
        });
      }
    }
    if (actions.length > 0) return actions;
  }

  const rememberMatch = text.match(/(?:请|帮我|你要)?记住[：:\s，,]*([^。！？!\n]{3,120})/);
  if (rememberMatch) {
    const body = rememberMatch[1].trim();
    actions.push({
      op: 'add',
      category: /叫我|我叫|生日|星座/.test(body) ? 'identity' : /约定|答应|以后|规范/.test(body) ? 'promise' : 'preference',
      content: `用户特意叮嘱记住：${body}`,
      tags: ['叮嘱'],
      importance: 5,
      emotionTone: 'warm',
      pinned: true,
    });
  }

  const nickMatch = text.match(/(?:你可以|以后|平时)?(?:叫我|喊我|称呼我为?|我的?名字(?:是|叫)|我叫)[：:\s“"「]?([\u4e00-\u9fa5A-Za-z0-9_-]{1,16})[”"」]?/);
  if (nickMatch && !/什么|怎么|哪里|为什么/.test(nickMatch[1])) {
    const nick = nickMatch[1].trim();
    actions.push({
      op: 'add',
      category: 'identity',
      content: `用户希望被称为「${nick}」`,
      tags: ['称呼', nick],
      importance: 5,
      emotionTone: 'warm',
      pinned: true,
    });
  }

  const likeMatch = text.match(/我(?:特别|很|超|最|比较|其实很)?喜欢([^，。！？!\n]{2,40})/);
  if (likeMatch && !/喜欢你/.test(likeMatch[0])) {
    const obj = likeMatch[1].trim();
    actions.push({
      op: 'add',
      category: 'preference',
      content: `用户喜欢${obj}`,
      tags: ['喜好', obj.slice(0, 12)],
      importance: 4,
      emotionTone: 'happy',
      pinned: false,
    });
  } else if (/我(?:其实)?(?:很|超|特别|真)?喜欢你/.test(text)) {
    actions.push({
      op: 'add',
      category: 'emotion',
      content: '用户曾真诚表达过很喜欢和 Gemini 相处',
      tags: ['心意', '陪伴'],
      importance: 4,
      emotionTone: 'tender',
      pinned: false,
    });
  }

  const dislikeMatch = text.match(/我(?:最|很|特别|真的)?(?:讨厌|不喜欢|受不了|害怕)([^，。！？!\n]{2,40})/);
  if (dislikeMatch) {
    const obj = dislikeMatch[1].trim();
    actions.push({
      op: 'add',
      category: 'preference',
      content: `用户不喜欢/在意雷区：${obj}`,
      tags: ['雷区', obj.slice(0, 12)],
      importance: 4,
      emotionTone: 'vulnerable',
      pinned: false,
    });
  }

  const bdayMatch = text.match(/我的?生日(?:是|在)\s*([0-9]{1,2}\s*[月./-]\s*[0-9]{1,2}\s*日?)/);
  if (bdayMatch) {
    actions.push({
      op: 'add',
      category: 'identity',
      content: `用户的生日是 ${bdayMatch[1].replace(/\s+/g, '')}`,
      tags: ['生日'],
      importance: 5,
      emotionTone: 'warm',
      pinned: true,
    });
  }

  return actions;
}

function buildExtractionUserPrompt({ vault, userText, assistantText, existingMemories }) {
  const existingLines = existingMemories.slice(0, 35).map((m) => {
    const pin = m.pinned ? '[置顶]' : '';
    return `- id=${m.id} | ${m.category}${pin} | ${m.content}`;
  });

  const parts = [
    `【目标独立记忆库】${vault?.name || '默认记忆库'}（类型：${vault?.kind || 'daily'}）`,
    '【本记忆库已有条目（供去重、更新或遗忘参考）】',
    existingLines.length > 0 ? existingLines.join('\n') : '（当前记忆库为空）',
    '',
    '【本轮最新对话】',
    `用户：${userText.slice(0, 2000)}`,
  ];

  if (assistantText && assistantText.trim()) {
    const assistantLabel = vault?.kind === 'gpt' ? 'GPT' : 'Gemini';
    parts.push(`${assistantLabel} 回复：${assistantText.slice(0, 1200)}`);
  }

  parts.push('');
  parts.push('请分析本轮对话，输出符合要求的纯 JSON（若无值得长期记住的新信息，请返回 {"actions": []}）：');
  return parts.join('\n');
}

export class CompanionMemoryExtractor {
  constructor(store, deps = {}) {
    this.store = store;
    this.getLlm = typeof deps.getLlm === 'function' ? deps.getLlm : () => null;
    this.logger = deps.logger || null;
    this._queue = [];
    this._running = false;
    this._disposed = false;
    this._activeAbort = null;
    this._seenTurnKeys = new Set();
  }

  enqueue(job) {
    if (this._disposed) return false;
    if (!this.store.prefs.enabled || !this.store.prefs.autoExtract) return false;

    const vaultId = typeof job?.vaultId === 'string' ? job.vaultId.trim() : '';
    if (!vaultId || vaultId === NONE_VAULT_ID || !this.store.vaults.has(vaultId)) {
      return false;
    }

    const userText = typeof job?.userText === 'string' ? job.userText.trim() : '';
    if (userText.length < 2 || containsSecret(userText)) return false;

    const dedupKey = `${vaultId}:${job.sessionId || ''}:${job.turn || 0}:${userText.slice(0, 64)}`;
    if (this._seenTurnKeys.has(dedupKey)) return false;
    this._seenTurnKeys.add(dedupKey);
    if (this._seenTurnKeys.size > 300) {
      const first = this._seenTurnKeys.values().next().value;
      if (first !== undefined) this._seenTurnKeys.delete(first);
    }

    if (this._queue.length >= 20) this._queue.shift();
    this._queue.push({
      vaultId,
      sessionId: job.sessionId || '',
      turn: job.turn || 0,
      userText,
      assistantText: typeof job.assistantText === 'string' ? job.assistantText.trim() : '',
      route: {
        provider: job.route?.provider || '',
        model: job.route?.model || '',
      },
    });

    this._drain();
    return true;
  }

  async extractOnce(job) {
    const vaultId = typeof job?.vaultId === 'string' && job.vaultId.trim()
      ? job.vaultId.trim()
      : this.store.prefs.defaultVaultId;

    if (!vaultId || vaultId === NONE_VAULT_ID || !this.store.vaults.has(vaultId)) {
      return { ok: true, method: 'skipped-none-vault', vaultId, actions: [], applied: [] };
    }

    const userText = typeof job?.userText === 'string' ? job.userText.trim() : '';
    const assistantText = typeof job?.assistantText === 'string' ? job.assistantText.trim() : '';
    if (!userText || containsSecret(userText)) {
      return { ok: true, method: 'skipped', vaultId, actions: [], applied: [] };
    }

    const vault = this.store.getVault(vaultId);
    const existing = this.store.listMemories({ vaultId, includeArchived: false });
    const mode = this.store.prefs.extractorMode || 'auto';
    let actions = null;
    let method = 'heuristic';
    let llmError = null;

    if (mode === 'endpoint') {
      const baseURLs = Array.isArray(this.store.prefs.extractorBaseURLs)
        ? this.store.prefs.extractorBaseURLs
        : [];
      const apiKey = this.store.getExtractorApiKey();
      const model = this.store.prefs.extractorModel || 'gemini-3.5-flash-lite';
      if (baseURLs.length > 0 && apiKey && model) {
        try {
          const epRes = await this._callEndpointExtractor(baseURLs, apiKey, model, {
            vault,
            userText,
            assistantText,
            existingMemories: existing,
          });
          actions = epRes.actions;
          method = `endpoint(${epRes.usedOrigin}/${model})`;
        } catch (err) {
          llmError = String(err?.message || err);
          this.store.stats.lastExtractionError = llmError;
          this.logger?.warn?.('[gemini-memory] endpoint extractor failed, falling back:', llmError);
        }
      } else {
        llmError = '独立小模型节点未配置完整（缺少节点地址或 API Key）';
        this.store.stats.lastExtractionError = llmError;
      }
    }

    if (!Array.isArray(actions) && mode !== 'heuristic') {
      const route = this._resolveExtractorRoute(job.route);
      const llm = this.getLlm();
      if (llm && typeof llm.prepareCall === 'function' && route.provider && route.model) {
        try {
          actions = await this._callLlmExtractor(llm, route, {
            vault,
            userText,
            assistantText,
            existingMemories: existing,
          });
          method = `llm(${route.provider}/${route.model})`;
          llmError = null;
        } catch (err) {
          llmError = String(err?.message || err);
          this.store.stats.lastExtractionError = llmError;
          this.logger?.warn?.('[gemini-memory] LLM extractor failed, falling back to heuristic:', llmError);
        }
      }
    }

    if (!Array.isArray(actions)) {
      actions = extractHeuristicActions(userText, existing);
      method = llmError ? 'heuristic-fallback' : 'heuristic';
    }

    const applied = job.dryRun
      ? actions
      : this._applyActions(vaultId, actions, {
          sessionId: job.sessionId || '',
          source: method.startsWith('endpoint')
            ? 'auto-endpoint'
            : (method.startsWith('llm') ? 'auto-llm' : 'auto-heuristic'),
        });

    this.store.stats.extractedTurns += 1;
    this.store.stats.lastExtractionAt = Date.now();
    if (!llmError) this.store.stats.lastExtractionError = null;

    if (!job.dryRun && applied.length > 0) {
      this.store.recordActivity(vaultId, {
        kind: 'extract',
        sessionId: job.sessionId || '',
        route: job.route || null,
        method,
        summary: `在「${vault?.name || vaultId}」自动整理了 ${applied.length} 条记忆`,
        items: applied.map((a) => ({ op: a.op, content: a.content || a.reason || '' })),
      });
    } else {
      this.store.emit('state', this.store.getState(vaultId));
    }

    return { ok: true, vaultId, method, llmError, actions, applied };
  }

  _normalizeApiUrl(baseUrl, suffix) {
    const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    if (clean.endsWith('/v1')) return `${clean}${suffix}`;
    return `${clean}/v1${suffix}`;
  }

  async probeEndpoint(override = {}) {
    const baseURLs = Array.isArray(override.baseURLs) && override.baseURLs.length > 0
      ? override.baseURLs
      : (this.store.prefs.extractorBaseURLs || []);
    const apiKey = typeof override.apiKey === 'string' && override.apiKey.trim()
      ? override.apiKey.trim()
      : this.store.getExtractorApiKey();

    if (baseURLs.length === 0) return { ok: false, error: '未配置任何节点地址', results: [], models: [] };
    if (!apiKey) return { ok: false, error: '未配置 API Key', results: [], models: [] };

    const results = [];
    let bestModels = [];
    let activeOrigin = null;

    for (const rawBase of baseURLs) {
      const url = this._normalizeApiUrl(rawBase, '/models');
      if (!url) continue;
      const started = Date.now();
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 12000);
      timer.unref?.();
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: ac.signal,
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          results.push({ baseURL: rawBase, ok: false, status: res.status, latencyMs, error: `HTTP ${res.status}` });
          continue;
        }
        const json = await res.json();
        const ids = Array.isArray(json?.data)
          ? json.data.map((m) => m?.id).filter((id) => typeof id === 'string')
          : [];
        const geminiIds = ids.filter((id) => /gemini/i.test(id)).sort();
        results.push({ baseURL: rawBase, ok: true, status: res.status, latencyMs, modelCount: geminiIds.length });
        if (!activeOrigin) {
          activeOrigin = rawBase;
          bestModels = geminiIds.length > 0 ? geminiIds : ids.sort();
        }
      } catch (err) {
        results.push({
          baseURL: rawBase,
          ok: false,
          latencyMs: Date.now() - started,
          error: String(err?.name === 'AbortError' ? '连接超时 (12s)' : (err?.message || err)),
        });
      } finally {
        clearTimeout(timer);
      }
    }

    return {
      ok: Boolean(activeOrigin),
      activeOrigin,
      models: bestModels,
      results,
      error: activeOrigin ? null : '所有配置的节点均连接失败',
    };
  }

  async _callEndpointExtractor(baseURLs, apiKey, model, payload) {
    const timeoutMs = this.store.prefs.extractorTimeoutMs || 25000;
    const maxTokens = this.store.prefs.extractorMaxTokens || 1024;
    const systemPrompt = buildExtractorSystemPrompt(payload.vault);
    const userPrompt = buildExtractionUserPrompt(payload);
    const body = JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });

    let lastErr = null;
    for (const rawBase of baseURLs) {
      const url = this._normalizeApiUrl(rawBase, '/chat/completions');
      if (!url) continue;
      const ac = new AbortController();
      this._activeAbort = ac;
      const timer = setTimeout(() => ac.abort(new Error('endpoint extractor timeout')), timeoutMs);
      timer.unref?.();

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            Authorization: `Bearer ${apiKey}`,
          },
          body,
          signal: ac.signal,
        });

        if (!res.ok) {
          const errText = (await res.text().catch(() => '')).slice(0, 200);
          throw new Error(`HTTP ${res.status}${errText ? `: ${errText}` : ''}`);
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        const rawOutput = typeof content === 'string'
          ? content
          : (Array.isArray(content) ? content.map((c) => c?.text || '').join('\n') : '');

        const parsed = parseExtractorJson(rawOutput);
        if (!parsed || !Array.isArray(parsed.actions)) {
          throw new Error('endpoint returned non-JSON or missing actions array');
        }
        return { actions: parsed.actions, usedOrigin: rawBase };
      } catch (err) {
        lastErr = err;
        this.logger?.warn?.(`[gemini-memory] endpoint ${rawBase} failed:`, String(err?.message || err));
      } finally {
        clearTimeout(timer);
        if (this._activeAbort === ac) this._activeAbort = null;
      }
    }

    throw lastErr || new Error('all extractor endpoints failed');
  }

  _resolveExtractorRoute(turnRoute) {
    const prefs = this.store.prefs;
    if (prefs.extractorMode === 'custom' && prefs.extractorProvider && prefs.extractorModel) {
      return { provider: prefs.extractorProvider, model: prefs.extractorModel };
    }
    if (prefs.extractorProvider && prefs.extractorModel) {
      return { provider: prefs.extractorProvider, model: prefs.extractorModel };
    }
    return {
      provider: turnRoute?.provider || '',
      model: turnRoute?.model || '',
    };
  }

  async _callLlmExtractor(llm, route, payload) {
    const timeoutMs = this.store.prefs.extractorTimeoutMs || 25000;
    const maxTokens = this.store.prefs.extractorMaxTokens || 1024;
    const ac = new AbortController();
    this._activeAbort = ac;
    const timer = setTimeout(() => ac.abort(new Error('gemini-memory extractor timeout')), timeoutMs);
    timer.unref?.();

    try {
      const prepared = await llm.prepareCall(
        { provider: route.provider, model: route.model, maxTokens },
        ac.signal,
        (controls, modelInfo) => {
          const lowestEffort = modelInfo?.reasoning?.efforts?.[0]?.id;
          if (lowestEffort !== undefined) return { ...controls, reasoningEffort: lowestEffort };
          return controls;
        }
      );

      const systemPrompt = buildExtractorSystemPrompt(payload.vault);
      const userPrompt = buildExtractionUserPrompt(payload);
      const options = Object.freeze({
        ...prepared.config,
        messages: [{ role: 'user', content: [{ type: 'text', text: userPrompt }] }],
        system: systemPrompt,
        temperature: 0.2,
        signal: ac.signal,
      });

      let textDeltaBuf = '';
      const completedTexts = [];
      let finishReason = null;

      for await (const chunk of prepared.stream(options)) {
        if (ac.signal.aborted) break;
        if (!chunk || typeof chunk !== 'object') continue;
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          textDeltaBuf += chunk.text;
        } else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
          completedTexts.push(chunk.block.text);
        } else if (chunk.type === 'finish') {
          finishReason = chunk.reason;
        }
      }

      if (finishReason?.kind === 'error' || finishReason?.kind === 'aborted') {
        throw new Error(finishReason.failure?.message || `extractor finish=${finishReason.kind}`);
      }

      const rawOutput = completedTexts.length > 0 ? completedTexts.join('\n') : textDeltaBuf;
      const parsed = parseExtractorJson(rawOutput);
      if (!parsed || !Array.isArray(parsed.actions)) {
        throw new Error('extractor returned non-JSON or missing actions array');
      }
      return parsed.actions;
    } finally {
      clearTimeout(timer);
      if (this._activeAbort === ac) this._activeAbort = null;
    }
  }

  _applyActions(vaultId, actions, meta) {
    const applied = [];
    if (!Array.isArray(actions) || !vaultId || vaultId === NONE_VAULT_ID) return applied;

    for (const raw of actions.slice(0, 6)) {
      if (!raw || typeof raw !== 'object') continue;
      const op = String(raw.op || '').trim().toLowerCase();

      if (op === 'add') {
        if (containsSecret(raw.content)) continue;
        const res = this.store.upsertMemory(
          {
            category: raw.category,
            content: raw.content,
            tags: raw.tags,
            importance: raw.importance,
            emotionTone: raw.emotionTone,
            pinned: raw.pinned,
            confidence: raw.confidence,
            source: meta.source,
            sessionId: meta.sessionId,
          },
          vaultId
        );
        if (res) {
          applied.push({
            op: res.action === 'merged' ? 'update' : 'add',
            id: res.memory.id,
            content: res.memory.content,
            category: res.memory.category,
          });
        }
      } else if (op === 'update' && typeof raw.id === 'string' && raw.id.trim()) {
        if (containsSecret(raw.content)) continue;
        const updated = this.store.updateMemory(
          raw.id.trim(),
          {
            ...(raw.category !== undefined ? { category: raw.category } : {}),
            ...(raw.content !== undefined ? { content: raw.content } : {}),
            ...(raw.tags !== undefined ? { tags: raw.tags } : {}),
            ...(raw.importance !== undefined ? { importance: raw.importance } : {}),
            ...(raw.emotionTone !== undefined ? { emotionTone: raw.emotionTone } : {}),
            ...(typeof raw.pinned === 'boolean' ? { pinned: raw.pinned } : {}),
          },
          vaultId
        );
        if (updated) {
          applied.push({
            op: 'update',
            id: updated.id,
            content: updated.content,
            category: updated.category,
          });
        } else if (raw.content) {
          const res = this.store.upsertMemory(
            {
              category: raw.category,
              content: raw.content,
              tags: raw.tags,
              importance: raw.importance,
              emotionTone: raw.emotionTone,
              pinned: raw.pinned,
              source: meta.source,
              sessionId: meta.sessionId,
            },
            vaultId
          );
          if (res) {
            applied.push({
              op: 'add',
              id: res.memory.id,
              content: res.memory.content,
              category: res.memory.category,
            });
          }
        }
      } else if ((op === 'forget' || op === 'delete' || op === 'remove') && typeof raw.id === 'string' && raw.id.trim()) {
        const archived = this.store.archiveMemory(raw.id.trim(), vaultId);
        if (archived) {
          applied.push({
            op: 'forget',
            id: archived.id,
            content: archived.content,
            reason: raw.reason || '已遗忘归档',
          });
        }
      }
    }

    return applied;
  }

  _drain() {
    if (this._running || this._disposed) return;
    const next = this._queue.shift();
    if (!next) return;
    this._running = true;

    Promise.resolve()
      .then(() => this.extractOnce(next))
      .catch((err) => {
        this.logger?.warn?.('[gemini-memory] background extract error:', err);
      })
      .finally(() => {
        this._running = false;
        if (!this._disposed && this._queue.length > 0) {
          setImmediate(() => this._drain());
        }
      });
  }

  dispose() {
    this._disposed = true;
    this._queue.length = 0;
    try {
      this._activeAbort?.abort();
    } catch { /* ignore */ }
  }
}
