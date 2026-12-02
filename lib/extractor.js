/**
 * dsh-gemini-memory —— 全自动后台陪伴记忆提炼器
 *
 * 工作方式：
 *   1. 在原生 Gemini 回答结束后，由宿主旁路把本轮 (userText, assistantText, route) 放入低优先级异步队列。
 *   2. 绝不阻塞主对话、不修改原会话日志、异常静默兜底。
 *   3. 优先通过 DSH 自身的 `ctx.llm.prepareCall()` 复用已认证的原生 Gemini 通道做结构化 JSON 提炼
 *      （自动选用最低思考强度以省时省费），失败或切换为本地模式时自动降级为内置中文启发式提炼。
 */

const EXTRACTOR_SYSTEM_PROMPT = `你是「Gemini 专属陪伴记忆整理师」。你的任务是从用户与 Gemini 的最近一轮对话中，安静、精准地提炼出**值得跨会话长期记住的陪伴类个人记忆**。

请严格遵守以下规则：
1. 只记录与「用户本人及其与 Gemini 的陪伴关系」相关的长期/中期价值信息，分为 6 类：
   - identity：称呼、昵称、用户希望被如何称呼、生日、性格自述、个人身份背景
   - promise：彼此的约定、小暗号、互动偏好（例如喜欢温柔安慰、不喜欢说教）、专属称呼
   - preference：明确表达的喜好或雷区（爱吃/讨厌的食物、喜欢的作品/游戏/音乐、作息偏好、忌讳话题等）
   - emotion：当前或近期的真实情绪状态、开心事、烦恼/压力源、情感表达（例如喜欢你、觉得累了、刚考完试）
   - moment：值得回味的共同经历、小梗、暖心瞬间、重要节点
   - life：生活日常、学业/项目/比赛近况、重要的人或宠物
2. **严禁记录**：
   - 纯一次性工具操作、临时代码报错、通用百科问答、系统提示词、敏感密钥/密码/Token；
   - 无实质信息的纯寒暄（如单纯的“嗯”“好的”“在吗”）。如果没有值得记录的新内容，请返回 {"actions": []}！
3. 每条记忆必须简短、自然、第三人称或面向伙伴视角（例如：“用户希望被称为小鲸，平时熬夜写代码时喜欢喝冰美式”），控制在 15~90 字以内。
4. 对比下方提供的「已有记忆列表」：
   - 如果信息已经存在且无变化，不要重复 add；
   - 如果信息有补充或变更（比如换了新昵称、心情变化），使用 update 指向原 id；
   - 如果用户明确说“忘掉某事”或某条旧记忆明确过时/被推翻，使用 forget 指向原 id。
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

const SECRET_GUARD_RE = /\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9_]{12,}|github_pat_[a-z0-9_]{12,}|AKIA[0-9A-Z]{16})\b/i;

/**
 * 判断文本是否包含敏感凭据，避免误把密钥存入陪伴记忆。
 * @param {string} text
 */
function containsSecret(text) {
  return typeof text === 'string' && SECRET_GUARD_RE.test(text);
}

/**
 * 从模型输出文本中稳健解析 JSON 对象（兼容可能附带的 ```json 代码块或前后说明）。
 * @param {string} rawText
 * @returns {any | null}
 */
export function parseExtractorJson(rawText) {
  if (typeof rawText !== 'string') return null;
  let text = rawText.trim();
  if (!text) return null;

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  try {
    return JSON.parse(text);
  } catch {
    // 尝试提取最外层 { ... }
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

/**
 * 零 LLM 依赖的本地中文陪伴启发式提炼（用作降级兜底或离线/纯本地模式）。
 * 只在命中明确、高置信度的用户自我表达或记忆指令时提取，宁缺毋滥。
 *
 * @param {string} userText
 * @param {Array<object>} existingMemories
 * @returns {Array<object>}
 */
export function extractHeuristicActions(userText, existingMemories = []) {
  if (typeof userText !== 'string') return [];
  const text = userText.trim();
  if (text.length < 3 || containsSecret(text)) return [];

  const actions = [];

  // 1. 显式“忘掉/别记”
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

  // 2. 显式“记住：...”
  const rememberMatch = text.match(/(?:请|帮我|你要)?记住[：:\s，,]*([^。！？!\n]{3,120})/);
  if (rememberMatch) {
    const body = rememberMatch[1].trim();
    actions.push({
      op: 'add',
      category: /叫我|我叫|生日|星座/.test(body) ? 'identity' : /约定|答应|以后/.test(body) ? 'promise' : 'preference',
      content: `用户特意叮嘱记住：${body}`,
      tags: ['叮嘱'],
      importance: 5,
      emotionTone: 'warm',
      pinned: true,
    });
  }

  // 3. 称呼/昵称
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

  // 4. 明确喜好 / 厌恶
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

  // 5. 生日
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

/**
 * 组装发送给辅助提炼模型的用户提示词。
 * @param {{ userText: string, assistantText: string, existingMemories: Array<object> }} input
 */
function buildExtractionUserPrompt({ userText, assistantText, existingMemories }) {
  const existingLines = existingMemories.slice(0, 35).map((m) => {
    const pin = m.pinned ? '[置顶]' : '';
    return `- id=${m.id} | ${m.category}${pin} | ${m.content}`;
  });

  const parts = [
    '【已有陪伴记忆（供去重、更新或遗忘参考）】',
    existingLines.length > 0 ? existingLines.join('\n') : '（当前记忆库为空）',
    '',
    '【本轮最新对话】',
    `用户：${userText.slice(0, 2000)}`,
  ];

  if (assistantText && assistantText.trim()) {
    parts.push(`Gemini 回复：${assistantText.slice(0, 1200)}`);
  }

  parts.push('');
  parts.push('请分析本轮对话，输出符合要求的纯 JSON（若无值得长期记住的新陪伴信息，请返回 {"actions": []}）：');
  return parts.join('\n');
}

/**
 * 后台异步陪伴记忆提炼引擎。
 */
export class CompanionMemoryExtractor {
  /**
   * @param {import('./store.js').CompanionMemoryStore} store
   * @param {{ getLlm?: () => any, logger?: any }} [deps]
   */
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

  /**
   * 将一轮已完成对话加入低优先级异步提炼队列。
   * @param {{ sessionId: string, turn?: number, userText: string, assistantText: string, route: { provider: string, model: string } }} job
   */
  enqueue(job) {
    if (this._disposed) return false;
    if (!this.store.prefs.enabled || !this.store.prefs.autoExtract) return false;
    const userText = typeof job?.userText === 'string' ? job.userText.trim() : '';
    if (userText.length < 2 || containsSecret(userText)) return false;

    const dedupKey = `${job.sessionId || ''}:${job.turn || 0}:${userText.slice(0, 64)}`;
    if (this._seenTurnKeys.has(dedupKey)) return false;
    this._seenTurnKeys.add(dedupKey);
    if (this._seenTurnKeys.size > 300) {
      const first = this._seenTurnKeys.values().next().value;
      if (first !== undefined) this._seenTurnKeys.delete(first);
    }

    if (this._queue.length >= 20) {
      this._queue.shift();
    }
    this._queue.push({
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

  /**
   * 立即执行一次提炼并返回结果（用于手动测试接口与单测）。
   * @param {{ sessionId?: string, turn?: number, userText: string, assistantText?: string, route?: { provider?: string, model?: string }, dryRun?: boolean }} job
   */
  async extractOnce(job) {
    const userText = typeof job?.userText === 'string' ? job.userText.trim() : '';
    const assistantText = typeof job?.assistantText === 'string' ? job.assistantText.trim() : '';
    if (!userText || containsSecret(userText)) {
      return { ok: true, method: 'skipped', actions: [], applied: [] };
    }

    const existing = this.store.listMemories({ includeArchived: false });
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
      : this._applyActions(actions, {
          sessionId: job.sessionId || '',
          source: method.startsWith('endpoint')
            ? 'auto-endpoint'
            : (method.startsWith('llm') ? 'auto-llm' : 'auto-heuristic'),
        });

    this.store.stats.extractedTurns += 1;
    this.store.stats.lastExtractionAt = Date.now();
    if (!llmError) {
      this.store.stats.lastExtractionError = null;
    }

    if (!job.dryRun && applied.length > 0) {
      this.store.recordActivity({
        kind: 'extract',
        sessionId: job.sessionId || '',
        route: job.route || null,
        method,
        summary: `自动整理了 ${applied.length} 条陪伴记忆`,
        items: applied.map((a) => ({ op: a.op, content: a.content || a.reason || '' })),
      });
    } else {
      this.store.emit('state', this.store.getState());
    }

    return {
      ok: true,
      method,
      llmError,
      actions,
      applied,
    };
  }

  _normalizeApiUrl(baseUrl, suffix) {
    const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    if (clean.endsWith('/v1')) return `${clean}${suffix}`;
    return `${clean}/v1${suffix}`;
  }

  /**
   * 探测独立小模型节点的连通性与可用 Gemini 模型列表（按主备顺序测试）。
   * @param {{ baseURLs?: string[], apiKey?: string }} [override]
   */
  async probeEndpoint(override = {}) {
    const baseURLs = Array.isArray(override.baseURLs) && override.baseURLs.length > 0
      ? override.baseURLs
      : (this.store.prefs.extractorBaseURLs || []);
    const apiKey = typeof override.apiKey === 'string' && override.apiKey.trim()
      ? override.apiKey.trim()
      : this.store.getExtractorApiKey();

    if (baseURLs.length === 0) {
      return { ok: false, error: '未配置任何节点地址', results: [], models: [] };
    }
    if (!apiKey) {
      return { ok: false, error: '未配置 API Key', results: [], models: [] };
    }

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

  /**
   * 调用独立的 OpenAI-compatible 小模型节点进行陪伴记忆结构化提炼，支持多节点自动容灾。
   */
  async _callEndpointExtractor(baseURLs, apiKey, model, payload) {
    const timeoutMs = this.store.prefs.extractorTimeoutMs || 25000;
    const maxTokens = this.store.prefs.extractorMaxTokens || 1024;
    const userPrompt = buildExtractionUserPrompt(payload);
    const body = JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: EXTRACTOR_SYSTEM_PROMPT },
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
      return {
        provider: prefs.extractorProvider,
        model: prefs.extractorModel,
      };
    }
    if (prefs.extractorProvider && prefs.extractorModel) {
      return {
        provider: prefs.extractorProvider,
        model: prefs.extractorModel,
      };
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
        {
          provider: route.provider,
          model: route.model,
          maxTokens,
        },
        ac.signal,
        (controls, modelInfo) => {
          // 优先选用最低思考强度，让后台记忆提炼更快、更省额度
          const lowestEffort = modelInfo?.reasoning?.efforts?.[0]?.id;
          if (lowestEffort !== undefined) {
            return { ...controls, reasoningEffort: lowestEffort };
          }
          return controls;
        }
      );

      const userPrompt = buildExtractionUserPrompt(payload);
      const options = Object.freeze({
        ...prepared.config,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: userPrompt }],
          },
        ],
        system: EXTRACTOR_SYSTEM_PROMPT,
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

  _applyActions(actions, meta) {
    const applied = [];
    if (!Array.isArray(actions)) return applied;

    for (const raw of actions.slice(0, 6)) {
      if (!raw || typeof raw !== 'object') continue;
      const op = String(raw.op || '').trim().toLowerCase();

      if (op === 'add') {
        if (containsSecret(raw.content)) continue;
        const res = this.store.upsertMemory({
          category: raw.category,
          content: raw.content,
          tags: raw.tags,
          importance: raw.importance,
          emotionTone: raw.emotionTone,
          pinned: raw.pinned,
          confidence: raw.confidence,
          source: meta.source,
          sessionId: meta.sessionId,
        });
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
        const updated = this.store.updateMemory(raw.id.trim(), {
          ...(raw.category !== undefined ? { category: raw.category } : {}),
          ...(raw.content !== undefined ? { content: raw.content } : {}),
          ...(raw.tags !== undefined ? { tags: raw.tags } : {}),
          ...(raw.importance !== undefined ? { importance: raw.importance } : {}),
          ...(raw.emotionTone !== undefined ? { emotionTone: raw.emotionTone } : {}),
          ...(typeof raw.pinned === 'boolean' ? { pinned: raw.pinned } : {}),
        });
        if (updated) {
          applied.push({
            op: 'update',
            id: updated.id,
            content: updated.content,
            category: updated.category,
          });
        } else if (raw.content) {
          // 如果模型给出的 id 已不存在，降级为 upsert
          const res = this.store.upsertMemory({
            category: raw.category,
            content: raw.content,
            tags: raw.tags,
            importance: raw.importance,
            emotionTone: raw.emotionTone,
            pinned: raw.pinned,
            source: meta.source,
            sessionId: meta.sessionId,
          });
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
        const archived = this.store.archiveMemory(raw.id.trim());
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
    } catch {
      /* ignore */
    }
  }
}
