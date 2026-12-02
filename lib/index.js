/**
 * dsh-gemini-memory —— DSH Cordis 宿主半侧（host half）
 *
 * 核心职责：
 *   1. 在 `system-prompt/assemble` 与 `agent/pre-step` 中解析当前会话的真实路由
 *      （兼容首次请求与会话中途切换模型），仅当命中「原生 Gemini」且非 chat 代理时，
 *      才注入陪伴核心档案与按话题检索的相关长期记忆；其他所有模型（DeepSeek / Claude /
 *      GPT / Grok / gemini-at-chat）原样放行，零修改、零注入。
 *   2. 旁路只读监听 `session/event`，仅当本轮回答由原生 Gemini 产生且回合结束时，
 *      异步静默把本轮对话送入后台提炼队列，自动新增/更新/遗忘陪伴记忆，绝不阻塞主流程。
 *   3. 在 DSH Web 服务器注册 `/gemini-memory/*` 同源 HTTP + SSE 路由，驱动 Web GUI 管理面板。
 */
import { randomUUID } from 'node:crypto';
import { evaluateRoute, resolveRouteFromSources } from './filter.js';
import { CompanionMemoryStore } from './store.js';
import { CompanionMemoryExtractor } from './extractor.js';

export const name = 'gemini-memory';

const MAX_JSON_BYTES = 256 * 1024;
const SSE_KEEPALIVE_MS = 25_000;

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

/**
 * 构造符合 DSH Message 不变式的不可变 UserMessage（零外部依赖）。
 * @param {string} text
 */
function createRecallUserMessage(text) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: 'gemini-companion-memory',
      form: 'recall',
    },
  });
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (message, statusCode) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      rejectBody(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        req.pause?.();
        fail(`Request body exceeds ${Math.round(maxBytes / 1024)} KB`, 413);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        rejectBody(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      rejectBody(err);
    });
  });
}

function parseQuery(req) {
  try {
    return new URL(req.url || '/', 'http://127.0.0.1').searchParams;
  } catch {
    return new URLSearchParams();
  }
}

/**
 * 从 DSH 消息的 content blocks 提取纯文本。
 * @param {any} content
 * @returns {string}
 */
function extractPlainText(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') {
      const t = block.text.trim();
      if (t) parts.push(t);
    }
  }
  return parts.join('\n').trim();
}

/**
 * 判断一条会话是否属于子代理会话。
 * @param {any} session
 * @returns {boolean}
 */
function isSubagentSession(session) {
  try {
    return session?.meta?.origin === 'subagent';
  } catch {
    return false;
  }
}

/**
 * 从 session 历史中读取最近 N 条真实用户输入，用于补强“嗯嗯就是那个”类承接句的检索上下文。
 * @param {any} session
 * @param {number} [limit]
 * @returns {string}
 */
function readRecentUserContext(session, limit = 2) {
  try {
    if (!session || typeof session.seq !== 'number' || typeof session.eventAt !== 'function') {
      return '';
    }
    const found = [];
    for (let seq = session.seq - 1; seq >= 0 && found.length < limit; seq -= 1) {
      const ev = session.eventAt(seq);
      if (ev?.type === 'user/message' && ev.data?.source?.kind === 'user') {
        const text = extractPlainText(ev.data.content);
        if (text) found.push(text.slice(0, 200));
      }
    }
    return found.reverse().join(' ');
  } catch {
    return '';
  }
}

export function apply(ctx, config) {
  const logger = ctx?.logger;
  const store = new CompanionMemoryStore(config ?? {}, { logger });
  const extractor = new CompanionMemoryExtractor(store, {
    getLlm: () => ctx?.llm ?? ctx?.get?.('llm') ?? null,
    logger,
  });

  const disposers = [];
  const sseClients = new Set();

  // 按 sessionId 缓存最近捕获到的真实路由（兼容会话中途切换模型）
  const sessionRoutes = new Map();
  // 按 sessionId 缓存当前进行中的回合缓冲（仅用于回合结束后的异步记忆提炼）
  const turnBuffers = new Map();

  const getDefaultModel = () => {
    try {
      const svc = ctx?.agentDefaultModel ?? ctx?.get?.('agentDefaultModel');
      return svc?.currentSelection?.() ?? null;
    } catch {
      return null;
    }
  };

  const rememberRoute = (sessionId, route) => {
    if (!sessionId || !route) return;
    const provider = typeof route.provider === 'string' ? route.provider.trim() : '';
    const model = typeof route.model === 'string' ? route.model.trim() : '';
    if (provider && model) {
      sessionRoutes.set(sessionId, { provider, model });
      if (sessionRoutes.size > 200) {
        const oldest = sessionRoutes.keys().next().value;
        if (oldest !== undefined) sessionRoutes.delete(oldest);
      }
    }
  };

  const broadcastSse = (eventName, payload) => {
    if (sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const onState = (state) => broadcastSse('state', state);
  const onMemories = (memories) => broadcastSse('memories', { items: memories });
  const onActivity = (entry) => broadcastSse('activity', entry);
  store.on('state', onState);
  store.on('memories', onMemories);
  store.on('activity', onActivity);

  const keepAliveTimer = setInterval(() => {
    if (sseClients.size === 0) return;
    for (const res of sseClients) {
      try {
        res.write(': keepalive\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, SSE_KEEPALIVE_MS);
  keepAliveTimer.unref?.();

  // --------------------------------------------------------------------------
  // 1. system-prompt/assemble 瀑布钩子：仅对原生 Gemini 注入陪伴记忆核心档案
  //    使用 { prepend: true }，使 `await next()` 在 installModelSelection 之后返回，
  //    从而拿到会话中途切换模型后的准确 `assembled.variables.provider / model`。
  // --------------------------------------------------------------------------
  try {
    if (typeof ctx.on === 'function') {
      const offAssemble = ctx.on(
        'system-prompt/assemble',
        async (_assembly, context, next) => {
          const assembled = await next();
          try {
            const agent = context?.agent;
            const session = agent?.session;
            const sessionId = session?.id || agent?.id || '';
            const route = resolveRouteFromSources({
              explicit: {
                provider: assembled?.variables?.provider,
                model: assembled?.variables?.model,
              },
              cached: sessionId ? sessionRoutes.get(sessionId) : null,
              agentOptions: agent?.options,
              requestHeaderConfig: session?.requestHeader?.()?.config,
              defaultModel: getDefaultModel(),
            });

            if (sessionId && route.provider && route.model) {
              rememberRoute(sessionId, route);
            }

            if (!store.prefs.enabled || !store.prefs.autoInject) {
              return assembled;
            }

            const verdict = evaluateRoute(route, store.prefs, {
              isSubagent: isSubagentSession(session),
            });
            if (!verdict.matched) {
              return assembled;
            }

            const profileText = store.renderSystemProfileSection();
            if (!profileText) return assembled;

            const existingSections = Array.isArray(assembled.sections) ? assembled.sections : [];
            const filtered = existingSections.filter((s) => s?.name !== 'gemini-companion-memory:core');
            return {
              ...assembled,
              sections: [
                ...filtered,
                {
                  name: 'gemini-companion-memory:core',
                  text: profileText,
                  // 绝不进行 {{variable}} 模板插值，防止记忆正文中的花括号触发系统报错
                  interpolate: false,
                },
              ],
            };
          } catch (err) {
            logger?.warn?.('[gemini-memory] system-prompt/assemble error (skipped safely):', err);
            return assembled;
          }
        },
        { prepend: true }
      );
      if (typeof offAssemble === 'function') disposers.push(offAssemble);
    }
  } catch (err) {
    logger?.warn?.('[gemini-memory] failed to register system-prompt/assemble listener:', err);
  }

  // --------------------------------------------------------------------------
  // 2. agent/pre-step 瀑布钩子：在原生 Gemini 收到真实用户消息前自动检索相关陪伴记忆
  // --------------------------------------------------------------------------
  try {
    if (typeof ctx.on === 'function') {
      const offPreStep = ctx.on(
        'agent/pre-step',
        async ({ agent, turn, signal }, next) => {
          const decision = await next();
          if (!decision || decision.kind === 'reject' || signal?.aborted) {
            return decision;
          }
          if (!store.prefs.enabled || !store.prefs.autoInject) {
            return decision;
          }

          try {
            const session = agent?.session;
            const sessionId = session?.id || agent?.id || '';
            const route = resolveRouteFromSources({
              cached: sessionId ? sessionRoutes.get(sessionId) : null,
              agentOptions: agent?.options,
              requestHeaderConfig: session?.requestHeader?.()?.config,
              defaultModel: getDefaultModel(),
            });

            const verdict = evaluateRoute(route, store.prefs, {
              isSubagent: isSubagentSession(session),
            });
            if (!verdict.matched) {
              return decision;
            }

            const messages = Array.isArray(decision.messages) ? decision.messages : [];
            // 只在包含真实用户消息的步骤中检索注入（工具回调续步不重复打扰）
            const realUserTexts = messages
              .filter((m) => m?.source?.kind === 'user')
              .map((m) => extractPlainText(m.content))
              .filter(Boolean);

            if (realUserTexts.length === 0) {
              return decision;
            }

            store.recordMatchedGemini(route, verdict.reason);

            const queryText = realUserTexts.join('\n');
            const recentContext = readRecentUserContext(session, 2);
            const recall = store.retrieveForTurn(queryText, {
              sessionId,
              turn,
              recentContext,
            });

            if (recall.items.length === 0) {
              return decision;
            }

            const recallText = store.renderRecallBlock(recall.items);
            if (!recallText) return decision;

            store.recordActivity({
              kind: 'recall',
              sessionId,
              turn,
              route,
              summary: `已为 Gemini 召回 ${recall.items.length} 条相关陪伴记忆`,
              items: recall.items.map((m) => ({ id: m.id, category: m.category, content: m.content })),
            });

            return {
              ...decision,
              messages: [...messages, createRecallUserMessage(recallText)],
            };
          } catch (err) {
            logger?.warn?.('[gemini-memory] agent/pre-step error (skipped safely):', err);
            return decision;
          }
        },
        { prepend: true }
      );
      if (typeof offPreStep === 'function') disposers.push(offPreStep);
    }
  } catch (err) {
    logger?.warn?.('[gemini-memory] failed to register agent/pre-step listener:', err);
  }

  // --------------------------------------------------------------------------
  // 3. session/event 旁路只读监听：追踪路由并在原生 Gemini 回合结束后自动提炼记忆
  // --------------------------------------------------------------------------
  try {
    if (typeof ctx.on === 'function') {
      const offSession = ctx.on('session/event', (session, event) => {
        try {
          if (!session || !event || typeof event.type !== 'string') return;
          const sessionId = session.id || '';
          if (!sessionId) return;

          if (event.type === 'model/selection') {
            const sel = event.data?.selection ?? event.data;
            rememberRoute(sessionId, sel);
            return;
          }
          if (event.type === 'request/header') {
            rememberRoute(sessionId, event.data?.header?.config);
            return;
          }
          if (event.type === 'request/context') {
            rememberRoute(sessionId, {
              provider: event.data?.provider,
              model: event.data?.model,
            });
            return;
          }

          if (event.type === 'turn/start') {
            turnBuffers.set(sessionId, {
              turn: event.data?.turn || 0,
              userTexts: [],
              assistantTexts: [],
              route: sessionRoutes.get(sessionId) || null,
              isSubagent: isSubagentSession(session),
            });
            return;
          }

          if (event.type === 'user/message') {
            // 只采集真正的用户输入，忽略插件注入的 recall/time-context/runtime-context
            if (event.data?.source?.kind !== 'user') return;
            const text = extractPlainText(event.data?.content);
            if (!text) return;
            let buf = turnBuffers.get(sessionId);
            if (!buf) {
              buf = {
                turn: 0,
                userTexts: [],
                assistantTexts: [],
                route: sessionRoutes.get(sessionId) || null,
                isSubagent: isSubagentSession(session),
              };
              turnBuffers.set(sessionId, buf);
            }
            buf.userTexts.push(text);
            return;
          }

          if (event.type === 'assistant/message') {
            const msg = event.data?.message;
            const src = msg?.source;
            const msgRoute = src && src.kind === 'model'
              ? { provider: src.provider || '', model: src.model || '' }
              : null;
            if (msgRoute?.provider && msgRoute?.model) {
              rememberRoute(sessionId, msgRoute);
            }
            const buf = turnBuffers.get(sessionId);
            if (buf) {
              if (msgRoute?.provider && msgRoute?.model) {
                buf.route = msgRoute;
              }
              const text = extractPlainText(msg?.content);
              if (text) buf.assistantTexts.push(text);
            }
            return;
          }

          if (event.type === 'turn/end') {
            const buf = turnBuffers.get(sessionId);
            turnBuffers.delete(sessionId);
            if (!buf || buf.userTexts.length === 0) return;

            const route = resolveRouteFromSources({
              explicit: buf.route,
              cached: sessionRoutes.get(sessionId),
              requestHeaderConfig: session?.requestHeader?.()?.config,
            });

            const verdict = evaluateRoute(route, store.prefs, {
              isSubagent: buf.isSubagent,
            });

            if (!verdict.matched) {
              if (route.model || route.provider) {
                store.recordSkippedNonGemini(route, verdict.reason);
              }
              return;
            }

            if (!store.prefs.enabled || !store.prefs.autoExtract) return;

            const userText = buf.userTexts.join('\n').trim();
            const assistantText = buf.assistantTexts.join('\n').trim();
            if (!userText) return;

            // 完全异步入队，绝不阻塞 turn/end 通知链路
            setImmediate(() => {
              try {
                extractor.enqueue({
                  sessionId,
                  turn: buf.turn || event.data?.turn || 0,
                  userText,
                  assistantText,
                  route,
                });
              } catch {
                /* 旁路静默保护 */
              }
            });
          }
        } catch {
          /* 旁路静默保护，绝不影响主流程 */
        }
      });
      if (typeof offSession === 'function') disposers.push(offSession);
    }
  } catch (err) {
    logger?.warn?.('[gemini-memory] failed to register session/event listener:', err);
  }

  // --------------------------------------------------------------------------
  // 4. 同源 Web HTTP + SSE 接口（供 DSH Web GUI 面板管理与实时查看动态）
  // --------------------------------------------------------------------------
  const mountWebRoutes = (webServer) => {
    if (!webServer || typeof webServer.register !== 'function') return [];
    const routeDisposers = [];
    const reg = (path, handler) => {
      const d = webServer.register({ kind: 'exact', path, handler });
      if (typeof d === 'function') routeDisposers.push(d);
    };

    // GET /gemini-memory/state
    reg('/gemini-memory/state', (_req, res) => {
      sendJson(res, 200, {
        ok: true,
        state: store.getState(),
        memories: store.listMemories({ includeArchived: false }),
        activity: store.activity.slice(0, 40),
      });
    });

    // PUT/POST /gemini-memory/prefs
    reg('/gemini-memory/prefs', async (req, res) => {
      if (req.method !== 'PUT' && req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 32 * 1024);
        const prefs = store.updatePrefs(body || {});
        sendJson(res, 200, { ok: true, prefs, state: store.getState() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET/POST /gemini-memory/memories
    reg('/gemini-memory/memories', async (req, res) => {
      if (req.method === 'GET') {
        const q = parseQuery(req);
        const items = store.listMemories({
          q: q.get('q') || '',
          category: q.get('category') || '',
          includeArchived: q.get('includeArchived') === '1' || q.get('includeArchived') === 'true',
          pinnedOnly: q.get('pinnedOnly') === '1' || q.get('pinnedOnly') === 'true',
        });
        sendJson(res, 200, { ok: true, items, state: store.getState() });
        return;
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req, 64 * 1024);
          const result = store.upsertMemory({
            ...body,
            source: 'manual',
          });
          if (!result) {
            sendJson(res, 400, { ok: false, error: '记忆内容不能为空且至少 2 个字符' });
            return;
          }
          store.recordActivity({
            kind: 'manual',
            summary: result.action === 'merged' ? '手动合并更新了一条陪伴记忆' : '手动新增了一条陪伴记忆',
            items: [{ op: result.action, content: result.memory.content }],
          });
          sendJson(res, 200, { ok: true, ...result, state: store.getState() });
        } catch (err) {
          sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
        }
        return;
      }
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
    });

    // PUT/POST /gemini-memory/memories/update
    reg('/gemini-memory/memories/update', async (req, res) => {
      if (req.method !== 'PUT' && req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 64 * 1024);
        if (!body?.id || typeof body.id !== 'string') {
          sendJson(res, 400, { ok: false, error: '缺少记忆 id' });
          return;
        }
        const updated = store.updateMemory(body.id, body);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: '未找到指定记忆或内容无效' });
          return;
        }
        sendJson(res, 200, { ok: true, memory: updated, state: store.getState() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/memories/delete
    reg('/gemini-memory/memories/delete', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        if (!body?.id || typeof body.id !== 'string') {
          sendJson(res, 400, { ok: false, error: '缺少记忆 id' });
          return;
        }
        const deleted = store.deleteMemory(body.id);
        if (!deleted) {
          sendJson(res, 404, { ok: false, error: '未找到指定记忆' });
          return;
        }
        sendJson(res, 200, { ok: true, state: store.getState() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET /gemini-memory/memories/export
    reg('/gemini-memory/memories/export', (_req, res) => {
      sendJson(res, 200, store.exportBackup());
    });

    // POST /gemini-memory/memories/import
    reg('/gemini-memory/memories/import', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 256 * 1024);
        const items = Array.isArray(body) ? body : body?.items;
        if (!Array.isArray(items)) {
          sendJson(res, 400, { ok: false, error: '请提供包含 items 数组的备份 JSON' });
          return;
        }
        const summary = store.importMemories(items);
        sendJson(res, 200, { ok: true, summary, state: store.getState() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET /gemini-memory/activity
    reg('/gemini-memory/activity', (_req, res) => {
      sendJson(res, 200, { ok: true, items: store.activity });
    });

    // POST /gemini-memory/test-route
    reg('/gemini-memory/test-route', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const verdict = evaluateRoute(
          { provider: body?.provider || '', model: body?.model || '' },
          store.prefs,
          { isSubagent: Boolean(body?.isSubagent) }
        );
        sendJson(res, 200, { ok: true, verdict });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/probe-endpoint
    reg('/gemini-memory/probe-endpoint', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const rawUrls = body?.baseURLs;
        const baseURLs = Array.isArray(rawUrls)
          ? rawUrls
          : (typeof rawUrls === 'string'
              ? rawUrls.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)
              : undefined);
        const probe = await extractor.probeEndpoint({
          baseURLs,
          apiKey: typeof body?.apiKey === 'string' ? body.apiKey.trim() : undefined,
        });
        sendJson(res, 200, probe);
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/extract-now
    reg('/gemini-memory/extract-now', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 64 * 1024);
        const result = await extractor.extractOnce({
          userText: body?.userText || '',
          assistantText: body?.assistantText || '',
          route: body?.route || getDefaultModel() || { provider: '', model: '' },
          dryRun: Boolean(body?.dryRun),
        });
        sendJson(res, 200, { ...result, state: store.getState() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET /gemini-memory/events (SSE)
    reg('/gemini-memory/events', (req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`event: state\ndata: ${JSON.stringify(store.getState())}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
    });

    return routeDisposers;
  };

  try {
    if (typeof ctx.inject === 'function') {
      const handle = ctx.inject(['webServer'], (scoped) => {
        const mounted = mountWebRoutes(scoped.webServer);
        scoped.on?.('dispose', () => {
          for (const d of mounted) {
            try { d(); } catch { /* ignore */ }
          }
        });
      });
      if (typeof handle === 'function') disposers.push(handle);
      else if (typeof handle?.dispose === 'function') disposers.push(() => handle.dispose());
    } else if (ctx?.webServer) {
      for (const d of mountWebRoutes(ctx.webServer)) disposers.push(d);
    }
  } catch (err) {
    logger?.warn?.('[gemini-memory] webServer injection skipped:', err);
  }

  ctx.on?.('dispose', () => {
    clearInterval(keepAliveTimer);
    extractor.dispose();
    store.off('state', onState);
    store.off('memories', onMemories);
    store.off('activity', onActivity);
    for (const res of sseClients) {
      try { res.end(); } catch { /* ignore */ }
    }
    sseClients.clear();
    for (const fn of disposers) {
      try { fn(); } catch { /* ignore */ }
    }
    disposers.length = 0;
  });

  // 返回内部句柄以便测试脚本直接校验
  return { store, extractor };
}
