/**
 * dsh-gemini-memory —— Gemini / GPT 路由过滤器
 *
 * 核心原则：
 *   1. 根据实际模型名识别 Gemini / GPT，不能仅凭 Provider 名放行。
 *   2. 默认排除 gemini-at-chat 及 chat-proxy、子代理会话。
 *   3. 其他模型零注入、零提炼，GPT 与 Gemini 的目标库由存储层隔离。
 */

export const DEFAULT_FILTER_PREFS = Object.freeze({
  excludeChatProxy: true,
  excludeProviders: ['gemini-at-chat'],
  includeProviders: [],
  modelPatterns: ['gemini', 'gpt'],
  skipSubagents: true,
});

/** 模型名是路由家族的唯一依据，支持 namespace/model 格式。 */
export function getRouteFamily(route) {
  const model = typeof route?.model === 'string' ? route.model.trim() : '';
  if (/(?:^|[/:])(?:chatgpt|gpt)(?:[-_.\d]|$)/i.test(model)) return 'gpt';
  if (/(?:^|[/:])gemini(?:[-_.\d]|$)/i.test(model)) return 'gemini';
  return null;
}

const CHAT_PROXY_PROVIDER_RE = /(?:^|[-_])chat(?:$|[-_])|chat[-_]?proxy/i;

/**
 * 规范化字符串列表配置（兼容数组或逗号/换行分隔字符串）。
 * @param {unknown} value
 * @param {string[]} [fallback]
 * @returns {string[]}
 */
export function normalizeStringList(value, fallback = []) {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/[\n,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [...fallback];
}

/**
 * 判断单个模式是否匹配目标字符串。
 * 支持：
 *   - `/pattern/flags` 正则语法
 *   - `*` 通配符语法（例如 `gemini-*`）
 *   - 普通大小写不敏感子串匹配（例如 `gemini`）
 * @param {string} target
 * @param {string} pattern
 * @returns {boolean}
 */
export function matchesPattern(target, pattern) {
  if (!target || !pattern) return false;
  const p = pattern.trim();
  if (!p) return false;

  if (p.length >= 2 && p.startsWith('/')) {
    const lastSlash = p.lastIndexOf('/');
    if (lastSlash > 0) {
      const body = p.slice(1, lastSlash);
      const flags = p.slice(lastSlash + 1) || 'i';
      try {
        return new RegExp(body, flags).test(target);
      } catch {
        return false;
      }
    }
  }

  if (p.includes('*')) {
    const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try {
      return new RegExp(`^${escaped}$`, 'i').test(target);
    } catch {
      return false;
    }
  }

  return target.toLowerCase().includes(p.toLowerCase());
}

/**
 * 精确匹配 Provider 名（支持精确大小写不敏感、通配符或 `/regex/`）。
 * @param {string} provider
 * @param {string} rule
 * @returns {boolean}
 */
function matchesProviderRule(provider, rule) {
  if (!provider || !rule) return false;
  const r = rule.trim();
  if (!r) return false;
  if ((r.startsWith('/') && r.lastIndexOf('/') > 0) || r.includes('*')) {
    return matchesPattern(provider, r);
  }
  return provider.toLowerCase() === r.toLowerCase();
}

/**
 * 评估一次请求路由是否属于允许生效的 Gemini / GPT 通道。
 * 返回结构化的判定结果与原因，便于日志追踪和前端测试器展示。
 *
 * @param {{ provider?: string, model?: string } | null | undefined} route
 * @param {object} [prefs]
 * @param {{ isSubagent?: boolean }} [meta]
 * @returns {{ matched: boolean, reason: string, provider: string, model: string }}
 */
export function evaluateRoute(route, prefs = {}, meta = {}) {
  const provider = typeof route?.provider === 'string' ? route.provider.trim() : '';
  const model = typeof route?.model === 'string' ? route.model.trim() : '';

  const skipSubagents = prefs.skipSubagents !== false;
  if (skipSubagents && meta?.isSubagent) {
    return {
      matched: false,
      reason: '子代理会话已跳过（不污染个人陪伴记忆）',
      provider,
      model,
    };
  }

  if (!model) {
    return {
      matched: false,
      reason: '缺少模型标识（model 为空）',
      provider,
      model,
    };
  }

  const excludeChatProxy = prefs.excludeChatProxy !== false;
  const excludeProviders = normalizeStringList(
    prefs.excludeProviders,
    DEFAULT_FILTER_PREFS.excludeProviders
  );
  const includeProviders = normalizeStringList(
    prefs.includeProviders,
    DEFAULT_FILTER_PREFS.includeProviders
  );
  const modelPatterns = normalizeStringList(
    prefs.modelPatterns,
    DEFAULT_FILTER_PREFS.modelPatterns
  );

  // 1. 显式排除 Provider（如 gemini-at-chat）
  if (provider) {
    for (const rule of excludeProviders) {
      if (matchesProviderRule(provider, rule)) {
        return {
          matched: false,
          reason: `Provider "${provider}" 命中排除规则 "${rule}"`,
          provider,
          model,
        };
      }
    }

    // 2. 自动排除纯聊天代理（名称含 chat / chat-proxy）
    if (excludeChatProxy && CHAT_PROXY_PROVIDER_RE.test(provider)) {
      return {
        matched: false,
        reason: `Provider "${provider}" 为纯聊天代理通道，已按记忆库策略排除`,
        provider,
        model,
      };
    }

    // 3. 若用户配置了 Provider 白名单，则必须命中白名单
    if (includeProviders.length > 0) {
      const inAllow = includeProviders.some((rule) => matchesProviderRule(provider, rule));
      if (!inAllow) {
        return {
          matched: false,
          reason: `Provider "${provider}" 不在允许白名单内`,
          provider,
          model,
        };
      }
    }
  } else if (includeProviders.length > 0) {
    return {
      matched: false,
      reason: '缺少 Provider 标识，无法匹配白名单',
      provider,
      model,
    };
  }

  const patterns = modelPatterns.length > 0 ? modelPatterns : ['gemini', 'gpt'];
  const family = getRouteFamily(route);
  const modelMatched = family && patterns.some((pattern) =>
    pattern.toLowerCase() === 'gpt' ? family === 'gpt' : matchesPattern(model, pattern));
  if (!modelMatched) {
    return {
      matched: false,
      reason: `模型 "${model}" 不在记忆库允许的模型系列中，已自动放行不干预`,
      provider,
      model,
    };
  }

  return {
    matched: true,
    reason: `命中 ${family === 'gpt' ? 'GPT' : '原生 Gemini'} 通道（${provider || 'default'} / ${model}）`,
    provider,
    model,
  };
}

/**
 * 快捷布尔判断。
 * @param {{ provider?: string, model?: string } | null | undefined} route
 * @param {object} [prefs]
 * @param {{ isSubagent?: boolean }} [meta]
 * @returns {boolean}
 */
export function isNativeGeminiRoute(route, prefs = {}, meta = {}) {
  return getRouteFamily(route) === 'gemini' && evaluateRoute(route, prefs, meta).matched;
}

/**
 * 从多个 DSH 运行时来源按优先级解析当前会话的实际路由。
 * 优先级：
 *   1. explicit (来自 system-prompt/assemble 变量或 assistant/message source)
 *   2. cached (本会话最新捕获到的路由)
 *   3. agent.options (创建/绑定时的静态路由)
 *   4. session.requestHeader()?.config (会话日志中最近一次已持久化路由)
 *   5. defaultModel (ctx.agentDefaultModel?.currentSelection())
 *
 * @param {object} sources
 * @returns {{ provider: string, model: string }}
 */
export function resolveRouteFromSources(sources = {}) {
  const candidates = [
    sources.explicit,
    sources.cached,
    sources.agentOptions,
    sources.requestHeaderConfig,
    sources.defaultModel,
  ];
  let provider = '';
  let model = '';
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'object') continue;
    const p = typeof cand.provider === 'string' ? cand.provider.trim() : '';
    const m = typeof cand.model === 'string' ? cand.model.trim() : '';
    // 如果某个来源同时给出了完整的 provider + model，直接采纳（避免把新 provider 和旧 model 混拼）
    if (p && m) {
      return { provider: p, model: m };
    }
    if (!provider && p) provider = p;
    if (!model && m) model = m;
  }
  return { provider, model };
}
