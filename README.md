# dsh-gemini-memory

专为 **DeepSeek Harness (DSH)** 打造的**原生 Gemini 专属全自动陪伴记忆插件**。

## 核心特点
- **严格模型/Provider 隔离**：仅对原生 Gemini 通道（如 `gemini`、`gemini-rc`、`gemini-at` 等）生效；默认排除 `gemini-at-chat` 纯聊天代理，以及 DeepSeek、Claude、GPT、Grok 和子代理会话，对其他模型零注入、零读取、零干扰。
- **全自动陪伴记忆**：
  - **回答前自动注入**：在 `system-prompt` 注入置顶核心档案（称呼、约定、核心偏好），并在 `agent/pre-step` 根据当前对话主题智能召回最相关的过往陪伴记忆（支持中文二元分词、情感权重与分类差异化时间衰减，并自动去重防刷屏）。
  - **回答后后台静默提炼**：回合结束后异步调用已认证的原生 Gemini 通道（自动选用最低思考强度省时省费）提炼称呼、喜好/雷区、情绪近况、约定默契、共同经历和生活日常，支持自动新增、合并更新与按意愿遗忘；API 不可用时自动降级为内置本地中文规则提炼。
- **DSH Web GUI 管理面板（快捷键 `Alt+M`）**：随时搜索、分类浏览、置顶、编辑、删除、手动新增、JSON 备份导出，实时查看自动召回/提炼动态，并内置路由过滤测试器。

## 安装与卸载

```bash
# 安装到当前 DSH profile（默认 desktop）
node tools/install-profile.mjs

# 卸载（记忆数据仍保留在 ~/.dsh/gemini-memory）
node tools/install-profile.mjs --uninstall

# 运行端到端测试
node tools/smoke-test.mjs
```

安装完成后重启 DSH GUI 即可生效。
