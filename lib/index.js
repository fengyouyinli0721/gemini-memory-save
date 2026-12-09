/**
 * dsh-gemini-memory —— DSH Cordis 宿主半侧（host half, v2 多库强隔离版）
 *
 * 核心职责：
 *   1. 严格按模型/Provider 过滤（仅原生 Gemini，排除 gemini-at-chat 及所有非 Gemini 模型）。
 *   2. 严格按 sessionId 单记忆库强制绑定与锁定：
 *      - `system-prompt/assemble`：仅注入该会话绑定记忆库的核心档案与对应场景语气；
 *      - `agent/pre-step`：首次真实原生 Gemini 交互立即硬锁定会话记忆库（locked=true），
 *        并仅从该库召回相关记忆；
 *      - `session/event`：回合结束后仅把本轮内容送入该会话所锁定记忆库的异步提炼队列；
 *      - 任何对已锁定会话的跨库切换请求都会在后端被强制拒绝（HTTP 409 SESSION_LOCKED），
 *        彻底避免记忆串味与污染。
 *   3. 在 DSH Web 服务器注册 `/gemini-memory/*` 同源 HTTP + SSE 路由，提供多记忆库管理、
 *      会话锁控制、快照备份/恢复与实时动态推送。
 */
import { randomUUID } from 'node:crypto';
import { evaluateRoute, resolveRouteFromSources } from './filter.js';
import { CompanionMemoryStore, NONE_VAULT_ID } from './store.js';
import { CompanionMemoryExtractor } from './extractor.js';

export const name = 'gemini-memory';

const MAX_JSON_BYTES = 512 * 1024;
const SSE_KEEPALIVE_MS = 25_000;
const EBBINGHAUS_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 每 6 小时后台静默执行一次艾宾浩斯遗忘扫描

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

function createRecallUserMessage(text, vaultId) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: 'gemini-companion-memory',
      form: 'recall',
      ...(vaultId ? { vaultId } : {}),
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

function isSubagentSession(session) {
  try {
    return session?.meta?.origin === 'subagent';
  } catch {
    return false;
  }
}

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
  const sessionRoutes = new Map();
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
  const onMemories = (payload) => broadcastSse('memories', payload);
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

  // 启动时执行一次静默艾宾浩斯遗忘扫描，之后每 6 小时自动巡检一次
  const runScheduledSweep = () => {
    try {
      if (store.prefs.enabled && store.prefs.ebbinghausEnabled) {
        store.runEbbinghausSweep();
      }
    } catch (err) {
      logger?.warn?.('[gemini-memory] ebbinghaus sweep error:', err);
    }
  };
  const startupSweepTimer = setTimeout(runScheduledSweep, 1500);
  startupSweepTimer.unref?.();
  const sweepTimer = setInterval(runScheduledSweep, EBBINGHAUS_SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();

  // --------------------------------------------------------------------------
  // 1. system-prompt/assemble：仅对原生 Gemini + 该会话绑定的唯一记忆库注入核心档案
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

            if (!store.prefs.enabled || !store.prefs.autoInject) return assembled;

            const verdict = evaluateRoute(route, store.prefs, {
              isSubagent: isSubagentSession(session),
            });
            if (!verdict.matched) return assembled;

            // 按 sessionId 解析唯一合法记忆库（不跨库）
            const resolved = store.resolveSessionVault(sessionId, { lockOnUse: false, route });
            if (!resolved.active || !resolved.vaultId) return assembled;

            // Prefix Cache 友好：同一会话内首次组装后冻结 system prompt 记忆段，
            // 后续轮次字节级完全一致，避免后台提炼记忆改写第 0 条 system 消息打穿缓存
            const profileText = store.getOrFreezeSessionSystemProfile(sessionId, resolved.vaultId);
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
  // 2. agent/pre-step：首次原生 Gemini 交互即硬锁定会话记忆库，并仅从该库召回
  // --------------------------------------------------------------------------
  try {
    if (typeof ctx.on === 'function') {
      const offPreStep = ctx.on(
        'agent/pre-step',
        async ({ agent, turn, signal, modelSelection }, next) => {
          const decision = await next();
          if (!decision || decision.kind === 'reject' || signal?.aborted) return decision;
          if (!store.prefs.enabled || !store.prefs.autoInject) return decision;

          try {
            const session = agent?.session;
            const sessionId = session?.id || agent?.id || '';
            const route = resolveRouteFromSources({
              explicit: modelSelection,
              cached: sessionId ? sessionRoutes.get(sessionId) : null,
              agentOptions: agent?.options,
              requestHeaderConfig: session?.requestHeader?.()?.config,
              defaultModel: getDefaultModel(),
            });

            const verdict = evaluateRoute(route, store.prefs, {
              isSubagent: isSubagentSession(session),
            });
            if (!verdict.matched) return decision;

            const messages = Array.isArray(decision.messages) ? decision.messages : [];
            const realUserTexts = messages
              .filter((m) => m?.source?.kind === 'user')
              .map((m) => extractPlainText(m.content))
              .filter(Boolean);

            if (realUserTexts.length === 0) return decision;

            // 一旦进入原生 Gemini 真实对话回合，立即强制锁定该会话的记忆库！
            const resolved = store.resolveSessionVault(sessionId, {
              lockOnUse: true,
              route,
              incrementTurn: true,
            });
            store.recordMatchedGemini(route, verdict.reason, resolved.vaultId);

            if (!resolved.active || !resolved.vaultId) return decision;

            const queryText = realUserTexts.join('\n');
            const recentContext = readRecentUserContext(session, 2);
            const recall = store.retrieveForTurn(queryText, {
              vaultId: resolved.vaultId,
              sessionId,
              turn,
              recentContext,
            });

            if (recall.items.length === 0) return decision;

            const recallText = store.renderRecallBlock(recall.items, resolved.vaultId);
            if (!recallText) return decision;

            store.recordActivity(resolved.vaultId, {
              kind: 'recall',
              sessionId,
              turn,
              route,
              summary: `为原生 Gemini 从「${resolved.vault?.name || resolved.vaultId}」召回 ${recall.items.length} 条记忆`,
              items: recall.items.map((m) => ({ id: m.id, category: m.category, content: m.content })),
            });

            return {
              ...decision,
              messages: [...messages, createRecallUserMessage(recallText, resolved.vaultId)],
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
  // 3. session/event 旁路只读监听：回合结束后仅写入该会话所锁定的唯一记忆库
  // --------------------------------------------------------------------------
  try {
    if (typeof ctx.on === 'function') {
      const offSession = ctx.on('session/event', (session, event) => {
        try {
          if (!session || !event || typeof event.type !== 'string') return;
          const sessionId = session.id || '';
          if (!sessionId) return;

          if (event.type === 'model/selection') {
            rememberRoute(sessionId, event.data?.selection ?? event.data);
            return;
          }
          if (event.type === 'request/header') {
            rememberRoute(sessionId, event.data?.header?.config);
            return;
          }
          if (event.type === 'request/context') {
            rememberRoute(sessionId, { provider: event.data?.provider, model: event.data?.model });
            return;
          }

          if (event.type === 'compaction/end' || event.type === 'compaction/summary') {
            store.resetSessionInjectedMemories(sessionId);
            return;
          }

          if (event.type === 'turn/start') {
            const existingBinding = store.getSessionBinding(sessionId);
            turnBuffers.set(sessionId, {
              turn: event.data?.turn || 0,
              userTexts: [],
              assistantTexts: [],
              route: sessionRoutes.get(sessionId) || null,
              vaultId: existingBinding?.vaultId || null,
              isSubagent: isSubagentSession(session),
            });
            return;
          }

          if (event.type === 'user/message') {
            if (event.data?.source?.kind !== 'user') return;
            const text = extractPlainText(event.data?.content);
            if (!text) return;
            let buf = turnBuffers.get(sessionId);
            if (!buf) {
              const existingBinding = store.getSessionBinding(sessionId);
              buf = {
                turn: 0,
                userTexts: [],
                assistantTexts: [],
                route: sessionRoutes.get(sessionId) || null,
                vaultId: existingBinding?.vaultId || null,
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
            if (msgRoute?.provider && msgRoute?.model) rememberRoute(sessionId, msgRoute);
            const buf = turnBuffers.get(sessionId);
            if (buf) {
              if (msgRoute?.provider && msgRoute?.model) buf.route = msgRoute;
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

            const verdict = evaluateRoute(route, store.prefs, { isSubagent: buf.isSubagent });
            if (!verdict.matched) {
              if (route.model || route.provider) {
                store.recordSkippedNonGemini(route, verdict.reason);
              }
              return;
            }

            if (!store.prefs.enabled || !store.prefs.autoExtract) return;

            // 严格按会话绑定的唯一记忆库落盘并硬锁定，绝不落到别的库
            const resolved = store.resolveSessionVault(sessionId, { lockOnUse: true, route });
            if (!resolved.active || !resolved.vaultId || resolved.vaultId === NONE_VAULT_ID) {
              return;
            }

            const userText = buf.userTexts.join('\n').trim();
            const assistantText = buf.assistantTexts.join('\n').trim();
            if (!userText) return;

            const lockedVaultId = resolved.vaultId;
            setImmediate(() => {
              try {
                extractor.enqueue({
                  vaultId: lockedVaultId,
                  sessionId,
                  turn: buf.turn || event.data?.turn || 0,
                  userText,
                  assistantText,
                  route,
                });
              } catch { /* 旁路静默保护 */ }
            });
          }
        } catch { /* 旁路静默保护 */ }
      });
      if (typeof offSession === 'function') disposers.push(offSession);
    }
  } catch (err) {
    logger?.warn?.('[gemini-memory] failed to register session/event listener:', err);
  }

  // --------------------------------------------------------------------------
  // 4. 同源 Web HTTP + SSE 接口
  // --------------------------------------------------------------------------
  const mountWebRoutes = (webServer) => {
    if (!webServer || typeof webServer.register !== 'function') return [];
    const routeDisposers = [];
    const reg = (path, handler) => {
      const d = webServer.register({ kind: 'exact', path, handler });
      if (typeof d === 'function') routeDisposers.push(d);
    };

    // GET /gemini-memory/state?vaultId=...&sessionId=...
    reg('/gemini-memory/state', (req, res) => {
      const q = parseQuery(req);
      const reqVaultId = q.get('vaultId') || '';
      const reqSessionId = q.get('sessionId') || '';
      const state = store.getState(reqVaultId);
      const viewVaultId = state.activeVaultId;
      sendJson(res, 200, {
        ok: true,
        state,
        viewVaultId,
        currentSessionBinding: reqSessionId ? store.getSessionBinding(reqSessionId) : null,
        memories: store.listMemories({ vaultId: viewVaultId, includeArchived: false }),
        archivedMemories: store.listMemories({ vaultId: viewVaultId, archivedOnly: true }),
        activity: store.listActivity({ vaultId: reqVaultId || '', limit: 50 }),
        backups: store.listBackups(),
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

    // GET/POST /gemini-memory/vaults
    reg('/gemini-memory/vaults', async (req, res) => {
      if (req.method === 'GET') {
        sendJson(res, 200, { ok: true, vaults: store.listVaults(), noneVault: store.getVault(NONE_VAULT_ID) });
        return;
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req, 32 * 1024);
          const result = store.createVault(body || {});
          sendJson(res, result.ok ? 200 : 400, { ...result, state: store.getState(result.vault?.id) });
        } catch (err) {
          sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
        }
        return;
      }
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
    });

    // PUT/POST /gemini-memory/vaults/update
    reg('/gemini-memory/vaults/update', async (req, res) => {
      if (req.method !== 'PUT' && req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 32 * 1024);
        if (!body?.id || typeof body.id !== 'string') {
          sendJson(res, 400, { ok: false, error: '缺少记忆库 id' });
          return;
        }
        const result = store.updateVault(body.id, body);
        sendJson(res, result.ok ? 200 : 404, { ...result, state: store.getState(body.id) });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/vaults/delete
    reg('/gemini-memory/vaults/delete', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        if (!body?.id || typeof body.id !== 'string') {
          sendJson(res, 400, { ok: false, error: '缺少记忆库 id' });
          return;
        }
        const result = store.deleteVault(body.id, { force: Boolean(body.force) });
        sendJson(res, result.ok ? 200 : (result.code === 'VAULT_IN_USE' ? 409 : 400), {
          ...result,
          state: store.getState(),
        });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET /gemini-memory/sessions?sessionId=...
    reg('/gemini-memory/sessions', (req, res) => {
      const q = parseQuery(req);
      const sid = q.get('sessionId') || '';
      sendJson(res, 200, {
        ok: true,
        binding: sid ? store.getSessionBinding(sid) : null,
        bindings: store.listSessionBindings(50),
      });
    });

    // POST /gemini-memory/sessions/bind
    reg('/gemini-memory/sessions/bind', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const result = store.bindSession(body?.sessionId, body?.vaultId, {
          lock: Boolean(body?.lock),
        });
        const status = result.ok ? 200 : (result.code === 'SESSION_LOCKED' ? 409 : 400);
        sendJson(res, status, { ...result, state: store.getState() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET /gemini-memory/backups?vaultId=...
    reg('/gemini-memory/backups', (req, res) => {
      const q = parseQuery(req);
      sendJson(res, 200, {
        ok: true,
        items: store.listBackups({ vaultId: q.get('vaultId') || '' }),
      });
    });

    // POST /gemini-memory/backups/create
    reg('/gemini-memory/backups/create', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const result = store.createBackup({
          vaultId: body?.vaultId || null,
          scope: body?.scope === 'all' ? 'all' : 'vault',
          label: body?.label || '',
        });
        sendJson(res, result.ok ? 200 : 400, {
          ...result,
          backups: store.listBackups(),
          state: store.getState(body?.vaultId || ''),
        });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/backups/restore
    reg('/gemini-memory/backups/restore', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const result = store.restoreBackup(body?.id, {
          mode: body?.mode || 'replace',
          targetVaultId: body?.targetVaultId || '',
          newVaultName: body?.newVaultName || '',
        });
        sendJson(res, result.ok ? 200 : 400, {
          ...result,
          backups: store.listBackups(),
          state: store.getState(result.vault?.id || result.vaultId || ''),
        });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/backups/delete
    reg('/gemini-memory/backups/delete', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const ok = store.deleteBackup(body?.id);
        sendJson(res, ok ? 200 : 404, { ok, backups: store.listBackups(), state: store.getState() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET/POST /gemini-memory/memories
    reg('/gemini-memory/memories', async (req, res) => {
      if (req.method === 'GET') {
        const q = parseQuery(req);
        const vaultId = q.get('vaultId') || '';
        const items = store.listMemories({
          vaultId,
          q: q.get('q') || '',
          category: q.get('category') || '',
          includeArchived: q.get('includeArchived') === '1' || q.get('includeArchived') === 'true',
          archivedOnly: q.get('archivedOnly') === '1' || q.get('archivedOnly') === 'true',
          pinnedOnly: q.get('pinnedOnly') === '1' || q.get('pinnedOnly') === 'true',
        });
        sendJson(res, 200, { ok: true, vaultId: vaultId || store.prefs.defaultVaultId, items, state: store.getState(vaultId) });
        return;
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req, 64 * 1024);
          const targetVaultId = body?.vaultId || '';
          const result = store.upsertMemory({ ...body, source: 'manual' }, targetVaultId);
          if (!result) {
            sendJson(res, 400, { ok: false, error: '记忆内容不能为空且目标记忆库必须有效' });
            return;
          }
          store.recordActivity(result.vaultId, {
            kind: 'manual',
            summary: result.action === 'merged' ? '手动合并更新了一条记忆' : '手动新增了一条记忆',
            items: [{ op: result.action, content: result.memory.content }],
          });
          sendJson(res, 200, { ok: true, ...result, state: store.getState(result.vaultId) });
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
        const updated = store.updateMemory(body.id, body, body.vaultId || '');
        if (!updated) {
          sendJson(res, 404, { ok: false, error: '未找到指定记忆或内容无效' });
          return;
        }
        sendJson(res, 200, { ok: true, memory: updated, state: store.getState(updated.vaultId) });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/memories/restore
    reg('/gemini-memory/memories/restore', async (req, res) => {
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
        const restored = store.restoreMemory(body.id, body.vaultId || '');
        if (!restored) {
          sendJson(res, 404, { ok: false, error: '未找到指定已遗忘记忆' });
          return;
        }
        sendJson(res, 200, { ok: true, memory: restored, state: store.getState(restored.vaultId) });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/memories/purge-archived
    reg('/gemini-memory/memories/purge-archived', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const result = store.purgeArchivedMemories(body?.vaultId || '');
        sendJson(res, result.ok ? 200 : 400, { ...result, state: store.getState(result.vaultId || '') });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // POST /gemini-memory/ebbinghaus/sweep
    reg('/gemini-memory/ebbinghaus/sweep', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 16 * 1024);
        const result = store.runEbbinghausSweep({
          vaultId: body?.vaultId || '',
          dryRun: Boolean(body?.dryRun),
          force: true,
        });
        sendJson(res, 200, { ...result, state: store.getState(body?.vaultId || '') });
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
        const deleted = store.deleteMemory(body.id, body.vaultId || '');
        if (!deleted) {
          sendJson(res, 404, { ok: false, error: '未找到指定记忆' });
          return;
        }
        sendJson(res, 200, { ok: true, state: store.getState(body.vaultId || '') });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET /gemini-memory/memories/export?vaultId=...&scope=vault|all
    reg('/gemini-memory/memories/export', (req, res) => {
      const q = parseQuery(req);
      const scope = q.get('scope') === 'all' ? 'all' : 'vault';
      const vaultId = q.get('vaultId') || '';
      sendJson(res, 200, store.exportBackup(vaultId, { scope }));
    });

    // POST /gemini-memory/memories/import
    reg('/gemini-memory/memories/import', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      try {
        const body = await readJsonBody(req, 512 * 1024);
        const items = Array.isArray(body) ? body : body?.items;
        const vaultId = body?.vaultId || '';
        if (!Array.isArray(items)) {
          sendJson(res, 400, { ok: false, error: '请提供包含 items 数组的备份 JSON' });
          return;
        }
        const summary = store.importMemories(items, vaultId);
        sendJson(res, 200, { ok: true, summary, state: store.getState(summary.vaultId) });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: String(err?.message || err) });
      }
    });

    // GET /gemini-memory/activity?vaultId=...
    reg('/gemini-memory/activity', (req, res) => {
      const q = parseQuery(req);
      sendJson(res, 200, {
        ok: true,
        items: store.listActivity({ vaultId: q.get('vaultId') || '', limit: 60 }),
      });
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
          vaultId: body?.vaultId || '',
          userText: body?.userText || '',
          assistantText: body?.assistantText || '',
          route: body?.route || getDefaultModel() || { provider: '', model: '' },
          dryRun: Boolean(body?.dryRun),
        });
        sendJson(res, 200, { ...result, state: store.getState(result.vaultId || '') });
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
    clearTimeout(startupSweepTimer);
    clearInterval(sweepTimer);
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

  return { store, extractor };
}
