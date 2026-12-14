import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateRoute, getRouteFamily, isNativeGeminiRoute } from '../lib/filter.js';
import { CompanionMemoryStore, NONE_VAULT_ID } from '../lib/store.js';

const tempDir = mkdtempSync(join(tmpdir(), 'dsh-gpt-memory-test-'));

try {
  const prefsPath = join(tempDir, 'prefs.json');
  writeFileSync(prefsPath, JSON.stringify({ modelPatterns: ['gemini'], defaultVaultId: 'daily' }));

  const store = new CompanionMemoryStore({}, { dataDir: tempDir });
  const gptRoute = { provider: 'openai', model: 'gpt-4o' };
  const geminiRoute = { provider: 'gemini', model: 'gemini-2.5-pro' };

  assert.equal(getRouteFamily(gptRoute), 'gpt');
  assert.equal(getRouteFamily({ provider: 'openai', model: 'openai/gpt-4.1' }), 'gpt');
  assert.equal(getRouteFamily({ provider: 'gpt', model: 'claude-sonnet-4' }), null);
  assert.equal(evaluateRoute(gptRoute, store.prefs).matched, true);
  assert.equal(evaluateRoute(geminiRoute, store.prefs).matched, true);
  assert.equal(evaluateRoute({ provider: 'claude', model: 'claude-sonnet-4' }, store.prefs).matched, false);
  assert.equal(evaluateRoute({ provider: 'openai-chat-proxy', model: 'gpt-4o' }, store.prefs).matched, false);
  assert.equal(evaluateRoute(gptRoute, store.prefs, { isSubagent: true }).matched, false);
  assert.equal(isNativeGeminiRoute(gptRoute, store.prefs), false);
  assert.equal(isNativeGeminiRoute(geminiRoute, store.prefs), true);
  assert.deepEqual(store.prefs.modelPatterns, ['gemini', 'gpt'], '旧版默认过滤应迁移为 Gemini + GPT');
  assert.equal(store.prefs.modelDefaultsVersion, 2);

  const listedIds = store.listVaults().map((vault) => vault.id);
  for (const id of ['daily', 'roleplay', 'coding', 'gpt']) assert.ok(listedIds.includes(id), `内置库 ${id} 应存在`);
  assert.equal(store.listMemories({ vaultId: 'gpt' }).length, 0, '升级不得把已有 Gemini 记忆复制到 GPT 库');

  const gptBinding = store.resolveSessionVault('gpt-session', { lockOnUse: true, route: gptRoute });
  assert.equal(gptBinding.active, true);
  assert.equal(gptBinding.vaultId, 'gpt', 'GPT 新会话应自动使用 GPT 专属库');
  assert.equal(gptBinding.locked, true);

  store.upsertMemory({ category: 'preference', content: '用户偏好先给简明结论，再提供可执行步骤。', pinned: true }, 'gpt');
  store.upsertMemory({ category: 'preference', content: 'Gemini 用户库中的隔离哨兵词：紫色海鸥。', pinned: true }, 'daily');
  const gptPrompt = store.renderSystemProfileSection('gpt');
  const geminiPrompt = store.renderSystemProfileSection('daily');
  assert.match(gptPrompt, /GPT 专属记忆/);
  assert.match(gptPrompt, /先给简明结论/);
  assert.doesNotMatch(gptPrompt, /紫色海鸥/);
  assert.doesNotMatch(geminiPrompt, /先给简明结论/);
  assert.match(geminiPrompt, /紫色海鸥/);
  const gptRecall = store.renderRecallBlock(store.listMemories({ vaultId: 'gpt' }), 'gpt');
  assert.match(gptRecall, /<gpt-companion-memory/);
  assert.doesNotMatch(gptRecall, /gemini-companion-memory/);

  const crossClone = store.createVault({ name: '错误跨模型克隆', kind: 'daily', cloneFromVaultId: 'gpt' });
  assert.equal(crossClone.ok, false, 'GPT 记忆库不得克隆到 Gemini 类型库');
  const customGpt = store.createVault({ name: '备用 GPT 库', kind: 'gpt' });
  assert.equal(customGpt.ok, true);
  assert.equal(store.updateVault(customGpt.vault.id, { kind: 'custom' }).ok, false, '不得把含 GPT 记忆的库改成 Gemini 类型');
  const gptBackup = store.createBackup({ vaultId: 'gpt' });
  assert.equal(gptBackup.ok, true);
  const crossRestore = store.restoreBackup(gptBackup.backup.id, { mode: 'merge', targetVaultId: 'daily' });
  assert.equal(crossRestore.ok, false, 'GPT 快照不得合并到 Gemini 库');
  assert.equal(store.listMemories({ vaultId: 'daily' }).some((m) => m.content.includes('先给简明结论')), false);

  const gptToGemini = store.resolveSessionVault('gpt-session', { lockOnUse: true, route: geminiRoute });
  assert.equal(gptToGemini.active, false, 'GPT 绑定切到 Gemini 后必须禁用 GPT 记忆');
  assert.equal(gptToGemini.reason, 'model-vault-mismatch');
  assert.equal(store.getSessionBinding('gpt-session').vaultId, 'gpt', '跨模型跳过不得改写原绑定');

  store.resolveSessionVault('gemini-session', { lockOnUse: true, route: geminiRoute });
  const geminiToGpt = store.resolveSessionVault('gemini-session', { lockOnUse: true, route: gptRoute });
  assert.equal(geminiToGpt.active, false, 'Gemini 绑定切到 GPT 后必须禁用 Gemini 记忆');
  assert.equal(store.getSessionBinding('gemini-session').vaultId, 'daily');

  store.updatePrefs({ defaultVaultId: NONE_VAULT_ID });
  const noMemory = store.resolveSessionVault('gpt-no-memory', { route: gptRoute });
  assert.equal(noMemory.vaultId, NONE_VAULT_ID, '用户将默认库设为无记忆后 GPT 也必须无记忆');
  assert.equal(noMemory.active, false);
  store.updatePrefs({ defaultVaultId: 'daily', sessionBindMode: 'strict-manual' });
  const manual = store.resolveSessionVault('gpt-manual', { route: gptRoute });
  assert.equal(manual.unbound, true, '严格手动模式必须保持未绑定');

  store.updatePrefs({ sessionBindMode: 'auto-default', modelPatterns: ['gemini'] });
  const reloaded = new CompanionMemoryStore({}, { dataDir: tempDir });
  assert.deepEqual(reloaded.prefs.modelPatterns, ['gemini'], '迁移一次后用户可自行将筛选改回 Gemini-only');

  console.log('GPT route, dedicated vault, isolation, no-memory, strict-manual, and upgrade tests passed.');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
