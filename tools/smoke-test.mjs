/**
 * dsh-gemini-memory v2.0 端到端防污染与多库隔离综合测试
 *
 * 覆盖：
 *   1. Gemini / GPT 路由隔离（排除 gemini-at-chat / DeepSeek / Claude / 子代理）
 *   2. 多独立记忆库（日常聊天 / 角色扮演 / 编程伙伴 / 自定义 / 纯净无记忆）物理与逻辑隔离
 *   3. 单会话单库强制锁定（防记忆污染）：
 *      - 角色扮演会话绝不混入编程记忆，编程会话绝不混入角色扮演记忆
 *      - 首轮对话自动硬锁定，中途尝试切换返回 HTTP 409 SESSION_LOCKED
 *      - 修改全局 defaultVaultId 绝不影响已锁定会话的注入与后台提炼
 *      - strict-manual 模式下未选库的新会话零注入、零写入
 *   4. 快照备份与恢复（单库快照 / 全库快照 / 回滚覆盖自动留底 / 恢复为新库）
 *   5. v1 旧版 memories.json 自动无损迁移（星空猫娘记忆自动归入 roleplay 并锁定旧会话，其他库保持纯净）
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { evaluateRoute } from '../lib/filter.js';
import { apply } from '../lib/index.js';
import { NONE_VAULT_ID } from '../lib/store.js';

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
  let rawBody = '';
  const res = {
    writableEnded: false,
    destroyed: false,
    writeHead(code) { statusCode = code; },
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
    json: rawBody ? JSON.parse(rawBody) : null,
  };
}

function makeAgent(id, provider, model) {
  return {
    id,
    options: { provider, model },
    session: {
      id,
      meta: {},
      requestHeader: () => ({ config: { provider, model } }),
    },
  };
}

async function runTests() {
  const tempDir = mkdtempSync(join(tmpdir(), 'dsh-gemini-memory-v2-'));
  const migrateDir = mkdtempSync(join(tmpdir(), 'dsh-gemini-memory-mig-'));

  try {
    console.log('1) 测试 Gemini / GPT 路由隔离过滤...');
    assert.equal(evaluateRoute({ provider: 'gemini', model: 'gemini-4-neon' }).matched, true);
    assert.equal(evaluateRoute({ provider: 'gemini-rc', model: 'gemini-3.5-flash-lite' }).matched, true);
    assert.equal(evaluateRoute({ provider: 'openai', model: 'gpt-4o' }).matched, true);
    assert.equal(evaluateRoute({ provider: 'openai', model: 'openai/gpt-4.1' }).matched, true);
    assert.equal(evaluateRoute({ provider: 'gemini-at-chat', model: 'gemini-4-neon' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'deepseek-official', model: 'deepseek-flash' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'ginka-claude', model: 'claude-4.5-sonnet' }).matched, false);
    assert.equal(evaluateRoute({ provider: 'gemini', model: 'gemini-4-neon' }, {}, { isSubagent: true }).matched, false);
    console.log('   ✓ 路由过滤通过');

    console.log('2) 测试多独立记忆库隔离与单会话强制锁（防记忆污染）...');
    let lastExtractSystemPrompt = '';
    let llmExtractCount = 0;
    const llmMock = {
      async prepareCall(req) {
        return {
          config: req,
          async *stream(opts) {
            llmExtractCount += 1;
            lastExtractSystemPrompt = opts.system || '';
            const isCoding = lastExtractSystemPrompt.includes('编程伙伴');
            const isGpt = lastExtractSystemPrompt.includes('GPT 专属');
            yield {
              type: 'text-delta',
              index: 0,
              text: JSON.stringify({
                actions: [
                  isCoding
                    ? {
                        op: 'add',
                        category: 'preference',
                        content: '用户偏好使用 TypeScript 和 pnpm 管理项目',
                        tags: ['TypeScript', 'pnpm'],
                        importance: 4,
                        emotionTone: 'neutral',
                        pinned: false,
                      }
                    : isGpt
                      ? {
                          op: 'add',
                          category: 'preference',
                          content: '用户偏好将 GPT 学习计划拆分成每周可执行任务',
                          tags: ['GPT', '学习计划'],
                          importance: 4,
                          emotionTone: 'neutral',
                          pinned: false,
                        }
                      : {
                          op: 'add',
                          category: 'moment',
                          content: '角色扮演中用户给星空猫娘起了专属暗号“哈基米喵喵嘎”',
                          tags: ['猫娘', '暗号'],
                          importance: 4,
                          emotionTone: 'playful',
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

    // 往 3 个独立记忆库分别写入专属记忆
    store.upsertMemory({ category: 'identity', content: '日常称呼：小鲸，喜欢喝热拿铁 {{literal}}', tags: ['称呼', '拿铁'], importance: 5, pinned: true }, 'daily');
    store.upsertMemory({ category: 'identity', content: '角色设定：蓝紫色猫耳星空猫娘少女', tags: ['猫娘', '人设'], importance: 5, pinned: true }, 'roleplay');
    store.upsertMemory({ category: 'moment', content: '猫娘剧情：深夜唱冰露脉动摇篮曲', tags: ['摇篮曲', '猫娘'], importance: 4, pinned: false }, 'roleplay');
    store.upsertMemory({ category: 'identity', content: '开发环境：Windows 11 + PowerShell 7 + Node 24', tags: ['Windows', 'Node'], importance: 5, pinned: true }, 'coding');
    store.upsertMemory({ category: 'preference', content: '代码风格：零第三方依赖、原子写盘、严格错误边界', tags: ['代码风格', '架构'], importance: 4, pinned: false }, 'coding');
    store.upsertMemory({ category: 'preference', content: 'GPT 专属测试档案：用户写作时喜欢先列提纲。', tags: ['GPT', '写作'], importance: 5, pinned: true }, 'gpt');

    // 选定具体记忆库（不传 lock）应立即锁定生效；选定无记忆模式则不锁死，随时可切入具体库
    const rpBindRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/sessions/bind', { sessionId: 'sess-rp', vaultId: 'roleplay' });
    assert.equal(rpBindRes.statusCode, 200);
    assert.equal(rpBindRes.json.binding.locked, true, '选定具体记忆库后应立即锁定生效');

    const codeBindRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/sessions/bind', { sessionId: 'sess-code', vaultId: 'coding' });
    assert.equal(codeBindRes.statusCode, 200);
    assert.equal(codeBindRes.json.binding.locked, true, '选定 coding 记忆库后应立即锁定生效');

    const cleanBindRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/sessions/bind', { sessionId: 'sess-clean', vaultId: NONE_VAULT_ID });
    assert.equal(cleanBindRes.statusCode, 200);
    assert.equal(cleanBindRes.json.binding.locked, false, '无记忆模式不应锁死，应允许随时切入其他记忆库');

    // 2a. 验证 sess-rp 只看到 roleplay 记忆，绝不混入 coding / daily
    const rpAgent = makeAgent('sess-rp', 'gemini', 'gemini-4-neon');
    const rpBase = { sections: [{ name: 'base', text: 'sys' }], contexts: [], tools: [], variables: { provider: 'gemini', model: 'gemini-4-neon' } };
    const rpAssembled = await ctx.runWaterfall('system-prompt/assemble', [rpBase, { agent: rpAgent }], async () => rpBase);
    assert.equal(rpAssembled.sections.length, 2);
    assert.match(rpAssembled.sections[1].text, /星空猫娘少女/);
    assert.doesNotMatch(rpAssembled.sections[1].text, /PowerShell|热拿铁/);

    const rpDec = await ctx.runWaterfall(
      'agent/pre-step',
      [{ agent: rpAgent, turn: 1, step: 1, signal: new AbortController().signal }],
      async () => ({ kind: 'enter', messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: '唱首摇篮曲吧' }], source: { kind: 'user' } }] })
    );
    assert.equal(rpDec.messages.length, 2);
    assert.match(rpDec.messages[1].content[0].text, /冰露脉动摇篮曲/);
    assert.doesNotMatch(rpDec.messages[1].content[0].text, /零第三方依赖|热拿铁/);

    // 首轮原生 Gemini 对话后，sess-rp 必须已被强制硬锁定！
    const rpBinding = store.getSessionBinding('sess-rp');
    assert.equal(rpBinding.locked, true, '首次原生 Gemini 交互后必须自动强制锁定');

    // 2a-cache. 验证 Prefix Cache 冻结稳定性：即使中途新增一条 pinned 核心记忆，
    // sess-rp 的第 0 条 system prompt 记忆段必须 100% 字节级不变，而新记忆通过末尾 recall 自然生效！
    const frozenRpSystemText = rpAssembled.sections[1].text;
    store.upsertMemory({
      category: 'identity',
      content: '中途新增的置顶设定：星空猫娘佩戴银色月亮发卡',
      tags: ['月亮发卡', '饰品'],
      importance: 5,
      pinned: true,
    }, 'roleplay');
    const rpAssembledTurn2 = await ctx.runWaterfall('system-prompt/assemble', [rpBase, { agent: rpAgent }], async () => rpBase);
    assert.equal(
      rpAssembledTurn2.sections[1].text,
      frozenRpSystemText,
      '同一会话内新增 pinned 记忆不得改写 system prompt，以 100% 保住 Prefix Cache'
    );
    const rpDecTurn2 = await ctx.runWaterfall(
      'agent/pre-step',
      [{ agent: rpAgent, turn: 2, step: 1, signal: new AbortController().signal }],
      async () => ({ kind: 'enter', messages: [{ id: 'u1b', role: 'user', content: [{ type: 'text', text: '你的月亮发卡真好看' }], source: { kind: 'user' } }] })
    );
    assert.equal(rpDecTurn2.messages.length, 2, '中途新增的置顶记忆应通过末尾 append-only recall 生效');
    assert.match(rpDecTurn2.messages[1].content[0].text, /银色月亮发卡/);
    assert.doesNotMatch(rpDecTurn2.messages[1].content[0].text, /冰露脉动摇篮曲/, '增量召回不得重复贴入第 1 轮已注入过的摇篮曲记忆');

    // 2a-delta. 连续闲聊（无新命中记忆）必须 0 冗余注入，彻底保住 Prefix Cache 高命中率
    const rpDecTurn3 = await ctx.runWaterfall(
      'agent/pre-step',
      [{ agent: rpAgent, turn: 3, step: 1, signal: new AbortController().signal }],
      async () => ({ kind: 'enter', messages: [{ id: 'u1c', role: 'user', content: [{ type: 'text', text: '嗯嗯今天天气真不错' }], source: { kind: 'user' } }] })
    );
    assert.equal(rpDecTurn3.messages.length, 1, '已注入过的记忆不得在后续闲聊中重复追加，确保 0 冗余 Token');

    // 2a-compaction. 触发 compaction/end 后，增量记忆记录重置，再次提到摇篮曲可重新召回
    ctx.emitSessionEvent({ id: 'sess-rp', meta: {} }, { type: 'compaction/end', data: {} });
    const rpDecTurn4 = await ctx.runWaterfall(
      'agent/pre-step',
      [{ agent: rpAgent, turn: 4, step: 1, signal: new AbortController().signal }],
      async () => ({ kind: 'enter', messages: [{ id: 'u1d', role: 'user', content: [{ type: 'text', text: '再唱首摇篮曲吧' }], source: { kind: 'user' } }] })
    );
    assert.equal(rpDecTurn4.messages.length, 2, '上下文压缩后应自动允许重新召回相关记忆');
    assert.match(rpDecTurn4.messages[1].content[0].text, /冰露脉动摇篮曲/);

    // 尝试把已锁定的 sess-rp 切到 coding -> 必须返回 HTTP 409 SESSION_LOCKED！
    const blockedSwitch = await callRoute(ctx.routes, 'POST', '/gemini-memory/sessions/bind', {
      sessionId: 'sess-rp',
      vaultId: 'coding',
    });
    assert.equal(blockedSwitch.statusCode, 409);
    assert.equal(blockedSwitch.json.code, 'SESSION_LOCKED');
    assert.equal(store.getSessionBinding('sess-rp').vaultId, 'roleplay', '拦截后原锁定关系绝不能改变');
    assert.equal(store.stats.blockedCrossVaultSwitches, 1);

    // 2b. 验证 sess-code 只看到 coding 记忆，绝不混入 roleplay / daily
    const codeAgent = makeAgent('sess-code', 'gemini', 'gemini-4-neon');
    const codeAssembled = await ctx.runWaterfall('system-prompt/assemble', [rpBase, { agent: codeAgent }], async () => rpBase);
    assert.match(codeAssembled.sections[1].text, /Windows 11 \+ PowerShell 7/);
    assert.doesNotMatch(codeAssembled.sections[1].text, /星空猫娘|热拿铁/);

    const codeDec = await ctx.runWaterfall(
      'agent/pre-step',
      [{ agent: codeAgent, turn: 1, step: 1, signal: new AbortController().signal }],
      async () => ({ kind: 'enter', messages: [{ id: 'u2', role: 'user', content: [{ type: 'text', text: '帮我写个插件架构' }], source: { kind: 'user' } }] })
    );
    assert.equal(codeDec.messages.length, 2);
    assert.match(codeDec.messages[1].content[0].text, /零第三方依赖/);
    assert.doesNotMatch(codeDec.messages[1].content[0].text, /摇篮曲|猫娘/);

    // 2c. 验证纯净无记忆会话 sess-clean：零系统提示注入、零召回、零提炼
    const cleanAgent = makeAgent('sess-clean', 'gemini', 'gemini-4-neon');
    const cleanAssembled = await ctx.runWaterfall('system-prompt/assemble', [rpBase, { agent: cleanAgent }], async () => rpBase);
    assert.equal(cleanAssembled.sections.length, 1, '纯净无记忆会话不得注入系统提示');
    const cleanDec = await ctx.runWaterfall(
      'agent/pre-step',
      [{ agent: cleanAgent, turn: 1, step: 1, signal: new AbortController().signal }],
      async () => ({ kind: 'enter', messages: [{ id: 'u3', role: 'user', content: [{ type: 'text', text: '聊聊猫娘和代码' }], source: { kind: 'user' } }] })
    );
    assert.equal(cleanDec.messages.length, 1, '纯净无记忆会话不得召回任何记忆');

    // 2c-upgrade. 验证允许从纯净无记忆 (__none__) 单向切换到具体记忆库，且切入后立即锁定防二次串库
    const upgradeRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/sessions/bind', {
      sessionId: 'sess-clean',
      vaultId: 'daily',
      lock: true,
    });
    assert.equal(upgradeRes.statusCode, 200, '无记忆模式应允许单向切换到具体记忆库');
    assert.equal(store.getSessionBinding('sess-clean').vaultId, 'daily');
    assert.equal(store.getSessionBinding('sess-clean').locked, true);
    const secondSwitch = await callRoute(ctx.routes, 'POST', '/gemini-memory/sessions/bind', {
      sessionId: 'sess-clean',
      vaultId: 'coding',
    });
    assert.equal(secondSwitch.statusCode, 409, '从无记忆切入具体记忆库后，再切换其他库必须被拦截');
    assert.equal(secondSwitch.json.code, 'SESSION_LOCKED');

    // 2c-empty. 验证空记忆库（0 条记忆且无自定义 systemHint）：零系统提示注入，当成没有插件一样
    const emptyVaultId = store.createVault({ name: '空白测试库', kind: 'daily' }).vault.id;
    store.bindSession('sess-empty', emptyVaultId, { lock: true });
    const emptyAgent = makeAgent('sess-empty', 'gemini', 'gemini-4-neon');
    const emptyAssembled = await ctx.runWaterfall('system-prompt/assemble', [rpBase, { agent: emptyAgent }], async () => rpBase);
    assert.equal(emptyAssembled.sections.length, 1, '空记忆库无任何记忆时不得注入系统提示段');

    // 2d. 即使中途修改全局 defaultVaultId 为 daily，已锁定的 sess-code 后台提炼依然只写入 coding，绝不污染 daily 或 roleplay！
    store.updatePrefs({ defaultVaultId: 'daily' });
    const codeSession = { id: 'sess-code', meta: {}, requestHeader: () => null };
    ctx.emitSessionEvent(codeSession, { type: 'turn/start', data: { turn: 1 } });
    ctx.emitSessionEvent(codeSession, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '以后项目我都用 TypeScript 和 pnpm' }] } });
    ctx.emitSessionEvent(codeSession, { type: 'assistant/message', data: { message: { source: { kind: 'model', provider: 'gemini', model: 'gemini-4-neon' }, content: [{ type: 'text', text: '没问题，TypeScript + pnpm 很稳。' }] } } });
    ctx.emitSessionEvent(codeSession, { type: 'turn/end', data: { turn: 1 } });

    await new Promise((r) => setTimeout(r, 120));
    assert.equal(llmExtractCount, 1);
    assert.ok(store.listMemories({ vaultId: 'coding' }).some((m) => m.content.includes('TypeScript')), '提炼结果应精确写入 coding 库');
    assert.equal(store.listMemories({ vaultId: 'daily' }).some((m) => m.content.includes('TypeScript')), false, '绝不能串写入 daily 库');
    assert.equal(store.listMemories({ vaultId: 'roleplay' }).some((m) => m.content.includes('TypeScript')), false, '绝不能串写入 roleplay 库');

    // 2d-gpt. GPT 新会话自动绑定 GPT 库，注入/召回与后台提炼均不得接触 Gemini 库。
    const gptAgent = makeAgent('sess-gpt', 'openai', 'gpt-4o');
    const gptBase = { sections: [{ name: 'base', text: 'sys' }], contexts: [], tools: [], variables: { provider: 'openai', model: 'gpt-4o' } };
    const gptAssembled = await ctx.runWaterfall('system-prompt/assemble', [gptBase, { agent: gptAgent }], async () => gptBase);
    assert.equal(gptAssembled.sections.length, 2);
    assert.match(gptAssembled.sections[1].text, /GPT 专属记忆/);
    assert.match(gptAssembled.sections[1].text, /用户写作时喜欢先列提纲/);
    assert.doesNotMatch(gptAssembled.sections[1].text, /小鲸|猫娘|PowerShell/);
    const gptBinding = store.getSessionBinding('sess-gpt');
    assert.equal(gptBinding.vaultId, 'gpt');
    assert.equal(gptBinding.locked, false, 'system prompt 组装应预绑定，真实对话回合再锁定');
    const gptDec = await ctx.runWaterfall(
      'agent/pre-step',
      [{ agent: gptAgent, turn: 1, step: 1, signal: new AbortController().signal }],
      async () => ({ kind: 'enter', messages: [{ id: 'gpt-u1', role: 'user', content: [{ type: 'text', text: '请帮我安排一份学习计划' }], source: { kind: 'user' } }] })
    );
    assert.ok([1, 2].includes(gptDec.messages.length), 'GPT 会话应进入处理且不能重复注入已有核心记忆');
    if (gptDec.messages.length === 2) {
      assert.match(gptDec.messages[1].content[0].text, /gpt-companion-memory/);
      assert.doesNotMatch(gptDec.messages[1].content[0].text, /gemini-companion-memory|冰露脉动/);
    }
    assert.equal(store.getSessionBinding('sess-gpt').locked, true);

    const gptSession = { id: 'sess-gpt', meta: {}, requestHeader: () => null };
    ctx.emitSessionEvent(gptSession, { type: 'turn/start', data: { turn: 1 } });
    ctx.emitSessionEvent(gptSession, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '我希望 GPT 学习计划拆分成每周可以完成的任务' }] } });
    ctx.emitSessionEvent(gptSession, { type: 'assistant/message', data: { message: { source: { kind: 'model', provider: 'openai', model: 'gpt-4o' }, content: [{ type: 'text', text: '我会按周拆分计划。' }] } } });
    ctx.emitSessionEvent(gptSession, { type: 'turn/end', data: { turn: 1 } });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(llmExtractCount, 2);
    assert.match(lastExtractSystemPrompt, /GPT 专属记忆整理师/);
    assert.ok(store.listMemories({ vaultId: 'gpt' }).some((m) => m.content.includes('GPT 学习计划')), 'GPT 提炼结果应落入 gpt 库');
    assert.equal(store.listMemories({ vaultId: 'daily' }).some((m) => m.content.includes('GPT 学习计划')), false);
    assert.equal(store.listMemories({ vaultId: 'coding' }).some((m) => m.content.includes('GPT 学习计划')), false);
    console.log('   ✓ GPT 会话自动绑定、系统提示、召回、提炼均隔离通过');

    // 2e. 测试 strict-manual 模式：未手动绑定的新会话零注入
    store.updatePrefs({ sessionBindMode: 'strict-manual' });
    const unboundAgent = makeAgent('sess-unbound', 'gemini', 'gemini-4-neon');
    const unboundAssembled = await ctx.runWaterfall('system-prompt/assemble', [rpBase, { agent: unboundAgent }], async () => rpBase);
    assert.equal(unboundAssembled.sections.length, 1, 'strict-manual 模式下未绑定会话不得注入记忆');
    store.updatePrefs({ sessionBindMode: 'auto-default' });
    console.log('   ✓ 多记忆库隔离、强制锁拦截 (409)、跨库零泄漏与 strict-manual 全部通过');

    console.log('3) 测试自定义记忆库、克隆、快照备份与回滚恢复...');
    const createCustom = await callRoute(ctx.routes, 'POST', '/gemini-memory/vaults', {
      name: '论文科研搭子',
      kind: 'coding',
      icon: '📚',
      cloneFromVaultId: 'coding',
    });
    assert.equal(createCustom.statusCode, 200);
    const customId = createCustom.json.vault.id;
    assert.ok(store.listMemories({ vaultId: customId }).length >= 3, '克隆库应拥有独立副本');

    // 给 roleplay 创建快照备份
    const bakRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/backups/create', {
      vaultId: 'roleplay',
      scope: 'vault',
      label: '猫娘剧情存档1',
    });
    assert.equal(bakRes.statusCode, 200);
    const bakId = bakRes.json.backup.id;

    // 往 roleplay 加一条“误操作测试数据”，然后回滚恢复快照
    store.upsertMemory({ category: 'life', content: '临时误写条目_应被回滚清除', tags: ['误写'] }, 'roleplay');
    assert.ok(store.listMemories({ vaultId: 'roleplay' }).some((m) => m.content.includes('误写')));

    const restoreRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/backups/restore', {
      id: bakId,
      mode: 'replace',
    });
    assert.equal(restoreRes.statusCode, 200);
    assert.equal(store.listMemories({ vaultId: 'roleplay' }).some((m) => m.content.includes('误写')), false, '回滚后误写条目应被清除');
    assert.ok(store.listMemories({ vaultId: 'roleplay' }).some((m) => m.content.includes('星空猫娘')), '回滚后原记忆应完整保留');
    assert.ok(store.listBackups({ vaultId: 'roleplay' }).length >= 2, '覆盖恢复前应自动生成留底快照');

    // 把快照恢复为全新独立记忆库
    const newVaultRestore = await callRoute(ctx.routes, 'POST', '/gemini-memory/backups/restore', {
      id: bakId,
      mode: 'new-vault',
      newVaultName: '猫娘平行世界分支',
    });
    assert.equal(newVaultRestore.statusCode, 200);
    assert.equal(newVaultRestore.json.vault.name, '猫娘平行世界分支');
    assert.ok(store.listMemories({ vaultId: newVaultRestore.json.vault.id }).some((m) => m.content.includes('星空猫娘')));

    console.log('   ✓ 克隆、快照创建、安全回滚与分支恢复全部通过');

    console.log('4) 测试艾宾浩斯遗忘曲线淘汰、间隔重复强化、置顶免疫与遗忘箱找回...');
    const oldEmotion = store.upsertMemory({
      category: 'emotion',
      content: '很久以前某天下午有点犯困',
      tags: ['犯困'],
      importance: 2,
      pinned: false,
    }, 'daily').memory;
    const reinforcedEmotion = store.upsertMemory({
      category: 'emotion',
      content: '经常被提起的温暖回忆（高召回复习）',
      tags: ['温暖'],
      importance: 4,
      pinned: false,
    }, 'daily').memory;

    // 模拟 45 天后的时间点：
    // - oldEmotion（importance=2, recallCount=0, stability≈9.8天）45 天后保持率 ≈ 1% < 15% -> 应被自动淘汰进遗忘箱
    // - reinforcedEmotion（importance=4, recallCount=10, stability≈66天）45 天后保持率 ≈ 50% -> 应存活
    // - daily 里的 pinned 核心记忆 -> 永久免疫自动遗忘
    const dailyRawList = store._vaultMemories.get('daily');
    const rawReinf = dailyRawList.find((x) => x.id === reinforcedEmotion.id);
    rawReinf.recallCount = 10;

    const futureNow = Date.now() + 45 * 86_400_000;
    const sweepRes = store.runEbbinghausSweep({ vaultId: 'daily', now: futureNow });
    assert.equal(sweepRes.ok, true);
    assert.ok(sweepRes.forgotten.some((f) => f.id === oldEmotion.id), '久未提及且低重要度的情绪记忆应被艾宾浩斯淘汰');
    assert.equal(sweepRes.forgotten.some((f) => f.id === reinforcedEmotion.id), false, '高频召回复习的记忆应因间隔重复效应存活');
    assert.equal(sweepRes.forgotten.some((f) => f.content.includes('小鲸')), false, '置顶核心档案必须永久免疫自动遗忘');

    // 验证已淘汰记忆进入遗忘回收站，并可通过 HTTP /memories/restore 一键找回
    const trashRes = await callRoute(ctx.routes, 'GET', '/gemini-memory/memories?vaultId=daily&archivedOnly=1');
    assert.equal(trashRes.statusCode, 200);
    assert.ok(trashRes.json.items.some((m) => m.id === oldEmotion.id), '被淘汰记忆应出现在遗忘回收站');

    const restoreMemRes = await callRoute(ctx.routes, 'POST', '/gemini-memory/memories/restore', {
      id: oldEmotion.id,
      vaultId: 'daily',
    });
    assert.equal(restoreMemRes.statusCode, 200);
    assert.equal(restoreMemRes.json.memory.archived, false);
    assert.equal(restoreMemRes.json.memory.recallCount, 1, '找回记忆应同时增加一次复习强化计数');
    assert.ok(store.listMemories({ vaultId: 'daily' }).some((m) => m.id === oldEmotion.id), '找回后应重新回到活跃记忆列表');

    ctx.emitDispose();
    console.log('   ✓ 艾宾浩斯淘汰、间隔重复强化、置顶免疫与遗忘箱找回全部通过');

    console.log('5) 测试 v1 旧版单库 memories.json 自动无损迁移...');
    writeFileSync(
      join(migrateDir, 'memories.json'),
      JSON.stringify({
        version: 1,
        items: [
          {
            id: 'old-1',
            category: 'identity',
            content: '用户的专属 Gemini 形象被设定为一位星空系猫娘少女',
            tags: ['星空猫娘', '人设'],
            importance: 5,
            pinned: true,
            sessionId: 'old-rp-session-001',
          },
          {
            id: 'old-2',
            category: 'moment',
            content: '用户喜欢用小笨猫逗弄星空猫娘',
            tags: ['猫娘', '小笨猫'],
            importance: 4,
            pinned: false,
            sessionId: 'old-rp-session-001',
          },
        ],
      }),
      'utf8'
    );

    const migCtx = createMockCtx();
    const { store: migStore } = apply(migCtx, { dataDir: migrateDir });
    assert.equal(migStore.listMemories({ vaultId: 'roleplay' }).length, 2, '旧猫娘记忆应自动迁移进 roleplay 独立库');
    assert.equal(migStore.listMemories({ vaultId: 'daily' }).length, 0, 'daily 库应保持 100% 纯净');
    assert.equal(migStore.listMemories({ vaultId: 'coding' }).length, 0, 'coding 库应保持 100% 纯净');
    const oldBinding = migStore.getSessionBinding('old-rp-session-001');
    assert.equal(oldBinding.vaultId, 'roleplay', '旧会话应自动绑定并锁定到 roleplay');
    assert.equal(oldBinding.locked, true);
    assert.ok(migStore.listBackups().length >= 1, '迁移时应自动生成一份备份快照');
    migCtx.emitDispose();
    console.log('   ✓ v1 无损迁移与旧会话自动锁定通过');

    console.log('\nALL V2 ISOLATION & BACKUP TESTS PASSED ✓');
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(migrateDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
