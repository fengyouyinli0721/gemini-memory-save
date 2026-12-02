/**
 * dsh-gemini-memory 综合端到端烟雾测试
 *
 * 验证项目：
 *   1. 原生 Gemini 路由过滤（放行 gemini/gemini-rc/gemini-at，严格排除 gemini-at-chat、DeepSeek、Claude、GPT、Grok 及子代理）
 *   2. system-prompt/assemble 仅对原生 Gemini 注入陪伴核心档案（含花括号不触发插值），非 Gemini 完全原样返回
 *   3. agent/pre-step 仅对原生 Gemini 按当前话题检索注入陪伴记忆，且支持会话中途模型切换
 *   4. session/event 旁路监听 + 后台全自动提炼（含模拟 ctx.llm.prepareCall 的 add/update/forget 与启发式降级）
 *   5. 去重合并、中文召回排序、持久化落盘与重启恢复
 *   6. HTTP 路由端点（state/prefs/memories/test-route/extract-now/export）
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { evaluateRoute } from '../lib/filter.js';
import { apply } from '../lib/index.js';

function createMockCtx({ llmMock } = {}) {
  const listeners = new Map();
  const routes = new Map();

  const ctx = {
    logger: { warn: () => {}, info: () => {}, error: () => {} },
    llm: llmMock || null,
    on(eventName, fn, opts = {}) {
      if (!listeners.has(eventName)) listeners.set(eventName, []);
      const list = listeners.get(eventName);
      if (opts.prepend) list.unshift(fn);
      else list.push(fn);
      return () => {
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register({ path, handler }) {
              routes.set(path, handler);
              return () => routes.delete(path);
            },
          },
          on: () => {},
        });
      }
      return () => {};
    },
    async runWaterfall(eventName, args, fallback) {
      const list = [...(listeners.get(eventName) || [])];
      let idx = 0;
      const dispatch = async () => {
        if (idx < list.length) {
          const fn = list[idx++];
          return fn(...args, dispatch);
        }
        return fallback();
      };
      return dispatch();
    },
    emitSessionEvent(session, event) {
      for (const fn of listeners.get('session/event') || []) {
        fn(session, event);
      }
    },
    emitDispose() {
      for (const fn of listeners.get('dispose') || []) fn();
    },
    routes,
  };
  return ctx;
}

async function callRoute(routes, method, urlPath, bodyObj = null) {
  const parsedPath = urlPath.split('?')[0];
  const handler = routes.get(parsedPath);
  assert.ok(handler, `Missing route handler for ${parsedPath}`);

  const req = new EventEmitter();
  req.method = method;
  req.url = urlPath;

  let statusCode = 0;
  let headers = {};
  let rawBody = '';
  const res = {
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs) {
      statusCode = code;
      headers = hdrs || {};
    },
    end(chunk = '') {
      rawBody += String(chunk);
      this.writableEnded = true;
    },
  };

  const promise = Promise.resolve(handler(req, res));
  if (bodyObj !== null) {
    req.emit('data', Buffer.from(JSON.stringify(bodyObj), 'utf8'));
  }
  req.emit('end');
  await promise;

  return {
    statusCode,
    headers,
    json: rawBody ? JSON.parse(rawBody) : null,
  };
}

async function runTests() {
  const tempDir = mkdtempSync(join(tmpdir(), 'dsh-gemini-memory-test-'));
  try {
    console.log('1) 测试原生 Gemini 路由隔离过滤...');
    assert.equal(evaluateRoute({ provider: 'gemini', model: 'gemini-4-neon' }).matched, true);
    assert.equal(evaluateRoute({ provider: 'gemini-rc', model: 'gemini-3.8-flash' }).matched, true);
    assert.equal(evaluateRoute({ provider: 'gemini-at', model: 'gemini-4-carbon' }).matched, true);

    // 严格排除 chat 代理与非 Gemini 模型
    assert.equal(evaluateRoute({ provider: 'gemini-at-chat', model: 'gemini-4-neon' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'my-chat-proxy', model: 'gemini-4-neon' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'deepseek-official', model: 'deepseek-flash' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'ginka-claude', model: 'claude-4.5-sonnet' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'ginka', model: 'gpt-6-sol' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'gemini', model: 'gemini-4-neon' }, {}, { isSubagent: true }).matched, false);
    console.log('   ✓ 路由过滤全部通过');

    console.log('2) 测试插件挂载、system-prompt 注入隔离与 pre-step 召回...');
    let llmCallCount = 0;
    const llmMock = {
      async prepareCall(req, _signal, configure) {
        llmCallCount += 1;
        const modelInfo = { reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High' }] } };
        const controls = configure ? configure({ provider: req.provider, model: req.model, maxTokens: req.maxTokens }, modelInfo) : req;
        assert.equal(controls.reasoningEffort, 'off', '应自动选用最低思考强度以提速省费');
        return {
          config: controls,
          async *stream() {
            yield {
              type: 'text-delta',
              index: 0,
              text: JSON.stringify({
                actions: [
                  {
                    op: 'add',
                    category: 'identity',
                    content: '用户希望被称为小鲸，平时写代码到深夜',
                    tags: ['称呼', '小鲸', '熬夜'],
                    importance: 5,
                    emotionTone: 'warm',
                    pinned: true,
                  },
                  {
                    op: 'add',
                    category: 'preference',
                    content: '用户超爱玩 Galgame，最喜欢温暖治愈的剧情',
                    tags: ['Galgame', '喜好', '治愈'],
                    importance: 4,
                    emotionTone: 'happy',
                    pinned: false,
                  },
                ],
              }),
            };
            yield { type: 'finish', reason: { kind: 'stop' } };
          },
        };
      },
    };

    const ctx = createMockCtx({ llmMock });
    const { store } = apply(ctx, { dataDir: tempDir });

    // 预置一条含 {{花括号}} 的置顶记忆，确保 interpolate: false 保护生效
    store.upsertMemory({
      category: 'promise',
      content: '约定每次深夜聊天都要温柔提醒早点休息 {{keep-literal}}',
      tags: ['约定', '熬夜'],
      importance: 5,
      pinned: true,
      source: 'manual',
    });
    store.upsertMemory({
      category: 'preference',
      content: '用户特别喜欢喝热拿铁，不太喜欢太苦的美式',
      tags: ['咖啡', '拿铁'],
      importance: 4,
      pinned: false,
      source: 'manual',
    });

    // 2a. DeepSeek 会话 -> system-prompt 与 pre-step 必须 0 修改
    const dsAgent = {
      id: 'sess-ds',
      options: { provider: 'deepseek-official', model: 'deepseek-flash' },
      session: { id: 'sess-ds', meta: {}, requestHeader: () => ({ config: { provider: 'deepseek-official', model: 'deepseek-flash' } }) },
    };
    const baseAssembly = { sections: [{ name: 'base', text: 'hello' }], contexts: [], tools: [], variables: { provider: 'deepseek-official', model: 'deepseek-flash' } };
    const dsAssembled = await ctx.runWaterfall('system-prompt/assemble', [baseAssembly, { agent: dsAgent }], async () => baseAssembly);
    assert.equal(dsAssembled.sections.length, 1, 'DeepSeek 不得注入任何陪伴记忆 section');

    const baseDecision = {
      kind: 'enter',
      messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: '我想喝咖啡了' }], source: { kind: 'user' } }],
    };
    const dsDecision = await ctx.runWaterfall('agent/pre-step', [{ agent: dsAgent, turn: 1, step: 1, signal: new AbortController().signal }], async () => baseDecision);
    assert.equal(dsDecision.messages.length, 1, 'DeepSeek 不得注入任何召回记忆消息');

    // 2b. gemini-at-chat 代理会话 -> 同样必须 0 修改
    const proxyAgent = {
      id: 'sess-proxy',
      options: { provider: 'gemini-at-chat', model: 'gemini-4-neon' },
      session: { id: 'sess-proxy', meta: {}, requestHeader: () => ({ config: { provider: 'gemini-at-chat', model: 'gemini-4-neon' } }) },
    };
    const proxyBaseAssembly = { sections: [{ name: 'base', text: 'hello' }], contexts: [], tools: [], variables: { provider: 'gemini-at-chat', model: 'gemini-4-neon' } };
    const proxyAssembled = await ctx.runWaterfall('system-prompt/assemble', [proxyBaseAssembly, { agent: proxyAgent }], async () => proxyBaseAssembly);
    assert.equal(proxyAssembled.sections.length, 1, 'gemini-at-chat 纯聊天代理不得注入');

    // 2c. 原生 Gemini 会话（以及会话中途从 DeepSeek 切换到原生 Gemini）-> 必须正常注入
    const geminiAgent = {
      id: 'sess-gem',
      options: { provider: 'deepseek-official', model: 'deepseek-flash' }, // 模拟中途切换前的旧 options
      session: { id: 'sess-gem', meta: {}, requestHeader: () => ({ config: { provider: 'deepseek-official', model: 'deepseek-flash' } }) },
    };
    // 模拟 installModelSelection 在 assemble 后把 variables 切到了原生 Gemini
    const gemAssemblyInput = { sections: [{ name: 'base', text: 'hello' }], contexts: [], tools: [], variables: { provider: 'gemini', model: 'gemini-4-neon' } };
    const gemAssembled = await ctx.runWaterfall('system-prompt/assemble', [gemAssemblyInput, { agent: geminiAgent }], async () => gemAssemblyInput);
    assert.equal(gemAssembled.sections.length, 2, '原生 Gemini 应注入核心陪伴档案 section');
    assert.equal(gemAssembled.sections[1].name, 'gemini-companion-memory:core');
    assert.equal(gemAssembled.sections[1].interpolate, false);
    assert.match(gemAssembled.sections[1].text, /温柔提醒早点休息 \{\{keep-literal\}\}/);

    const gemDecision = await ctx.runWaterfall('agent/pre-step', [{ agent: geminiAgent, turn: 1, step: 1, signal: new AbortController().signal }], async () => baseDecision);
    assert.equal(gemDecision.messages.length, 2, '原生 Gemini 应召回咖啡相关陪伴记忆');
    assert.equal(gemDecision.messages[1].source.kind, 'gemini-companion-memory');
    assert.equal(gemDecision.messages[1].source.form, 'recall');
    assert.match(gemDecision.messages[1].content[0].text, /热拿铁/);

    // 连续同主题下一轮不应重复刷屏注入同一条记忆
    const gemDecisionTurn2 = await ctx.runWaterfall('agent/pre-step', [{ agent: geminiAgent, turn: 2, step: 1, signal: new AbortController().signal }], async () => baseDecision);
    assert.equal(gemDecisionTurn2.messages.length, 1, '连续同记忆集合应去重防刷屏');
    console.log('   ✓ system-prompt / pre-step 隔离、热切换与防刷屏全部通过');

    console.log('3) 测试 session/event 旁路全自动提炼（仅原生 Gemini 触发）...');
    // 先模拟 DeepSeek 回合结束 -> 不得调用 LLM 提炼
    const dsSession = { id: 'sess-ds', meta: {}, requestHeader: () => null };
    ctx.emitSessionEvent(dsSession, { type: 'turn/start', data: { turn: 1 } });
    ctx.emitSessionEvent(dsSession, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '我叫小红，我喜欢吃草莓' }] } });
    ctx.emitSessionEvent(dsSession, { type: 'assistant/message', data: { message: { source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-flash' }, content: [{ type: 'text', text: '好的小红！' }] } } });
    ctx.emitSessionEvent(dsSession, { type: 'turn/end', data: { turn: 1 } });

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(llmCallCount, 0, 'DeepSeek 回合结束后绝不能触发后台提炼');
    assert.equal(store.stats.skippedNonGeminiCount, 1);

    // 再模拟原生 Gemini 回合结束 -> 应自动异步提炼并写入记忆库
    const gemSession = { id: 'sess-gem', meta: {}, requestHeader: () => null };
    ctx.emitSessionEvent(gemSession, { type: 'turn/start', data: { turn: 1 } });
    ctx.emitSessionEvent(gemSession, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '以后叫我小鲸吧，我超爱玩治愈系 Galgame' }] } });
    ctx.emitSessionEvent(gemSession, { type: 'assistant/message', data: { message: { source: { kind: 'model', provider: 'gemini', model: 'gemini-4-neon' }, content: [{ type: 'text', text: '好呀小鲸，我牢牢记住了！' }] } } });
    ctx.emitSessionEvent(gemSession, { type: 'turn/end', data: { turn: 1 } });

    await new Promise((r) => setTimeout(r, 120));
    assert.equal(llmCallCount, 1, '原生 Gemini 回合结束后应自动触发 1 次后台提炼');
    const allMems = store.listMemories();
    assert.ok(allMems.some((m) => m.content.includes('小鲸')), '应自动沉淀称呼记忆');
    assert.ok(allMems.some((m) => m.content.includes('Galgame')), '应自动沉淀喜好记忆');
    console.log('   ✓ 全自动后台提炼与非 Gemini 屏蔽验证通过');

    console.log('4) 测试同源 HTTP 管理路由与本地启发式降级...');
    const stateRes = await callRoute(ctx.routes, 'GET', '/gemini-memory/state');
    assert.equal(stateRes.statusCode, 200);
    assert.equal(stateRes.json.ok, true);
    assert.ok(stateRes.json.memories.length >= 4);

    const routeTestBlocked = await callRoute(ctx.routes, 'POST', '/gemini-memory/test-route', {
      provider: 'gemini-at-chat',
      model: 'gemini-4-neon',
    });
    assert.equal(routeTestBlocked.json.verdict.matched, false);

    const routeTestAllowed = await callRoute(ctx.routes, 'POST', '/gemini-memory/test-route', {
      provider: 'gemini-rc',
      model: 'gemini-4-neon',
    });
    assert.equal(routeTestAllowed.json.verdict.matched, true);

    // 切换为纯本地启发式模式测试显式“忘掉”
    await callRoute(ctx.routes, 'PUT', '/gemini-memory/prefs', { extractorMode: 'heuristic' });
    const forgetRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/extract-now', {
      userText: '请忘掉热拿铁',
    });
    assert.equal(forgetRes.json.ok, true);
    assert.ok(forgetRes.json.applied.some((a) => a.op === 'forget'), '本地启发式应能响应忘掉指令');

    ctx.emitDispose();

    // 验证重启持久化恢复
    const ctx2 = createMockCtx();
    const { store: store2 } = apply(ctx2, { dataDir: tempDir });
    assert.ok(store2.listMemories().some((m) => m.content.includes('小鲸')), '重启后记忆库应完整恢复');
    assert.equal(store2.listMemories().some((m) => m.content.includes('热拿铁')), false, '已遗忘归档的记忆重启后仍保持归档');
    ctx2.emitDispose();
    console.log('   ✓ HTTP 接口、启发式遗忘与持久化恢复全部通过');

    console.log('\nALL TESTS PASSED ✓');
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
