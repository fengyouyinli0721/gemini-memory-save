# dsh-gemini-memory (v2.0)

专为 **DeepSeek Harness (DSH)** 打造的**原生 Gemini 专属多记忆库强隔离插件**。

## 核心特性

1. **严格原生 Gemini 通道过滤**
   - 仅对原生 Gemini 通道（如 `gemini`、`gemini-rc`、`gemini-at`）生效；
   - 默认自动排除 `gemini-at-chat` 纯聊天代理，以及 DeepSeek、Claude、GPT、Grok 和子代理会话，零注入、零读取、零干扰。

2. **多套完全独立的记忆库（Vault）**
   - 内置三大场景独立记忆库，各自拥有独立的物理存储文件、分类标签、系统提示风格与后台提炼规则：
     - **💬 日常聊天 (`daily`)**：称呼、喜好/雷区、心情近况、约定、生活点滴。
     - **🎭 角色扮演 (`roleplay`)**：专属人设、世界观、暗号羁绊、剧情名场面。
     - **💻 编程伙伴 (`coding`)**：技术栈偏好、代码风格、协作规范、踩坑经验、在研项目（保持专业务实，绝不混入角色扮演口吻）。
   - 支持自由新建、克隆自定义记忆库，也支持 **🚫 纯净无记忆 (`__none__`)** 模式。

3. **单会话单库强制锁定（防记忆污染核心防线）**
   - 每个会话（`sessionId`）**只允许绑定一个记忆库**，绑定关系持久化在 `~/.dsh/gemini-memory/session-bindings.json`；
   - **创建新窗口 / 新会话时一键直选**：在空白新窗口的输入框正上方自动出现「🛡️ 新窗口 Gemini 记忆库」快捷选择条（`💬 日常聊天` / `🎭 角色扮演` / `💻 编程伙伴` / 自定义库 / `🚫 纯净无记忆`），发第一条消息前一键点选，发消息后自动隐藏并强制硬锁定（`locked: true`）；
   - 锁定后后端强制拒绝中途切换记忆库（返回 `409 SESSION_LOCKED`），且在面板浏览其他库或修改默认库**绝不影响已锁定会话**的注入和后台提炼目标；
   - 支持切换为「**严格手动选定模式 (`strict-manual`)**」：未手动选定记忆库的新会话一律零注入、零记录。

4. **快照备份、克隆与安全回滚**
   - 支持为单个记忆库或全部记忆库创建带时间戳的快照备份（`~/.dsh/gemini-memory/backups/`）；
   - 支持**回滚覆盖**（覆盖前自动为当前数据创建留底快照，防误操作）、**合并恢复**、**恢复为全新独立记忆库**，以及单库/全库 JSON 导出。

5. **全自动后台小模型记忆提炼**
   - 支持独立小模型节点（支持主备地址自动容灾，如 RelayCore `gemini-3.5-flash-lite`）、自动复用当前原生 Gemini、指定 DSH Provider/Model 或纯本地规则兜底。

## 安装与测试

```bash
# 安装到当前 DSH profile（默认 desktop）
node tools/install-profile.mjs

# 卸载（记忆库与快照仍安全保留在 ~/.dsh/gemini-memory）
node tools/install-profile.mjs --uninstall

# 运行端到端防污染与多库隔离测试
node tools/smoke-test.mjs
```

安装后重启 DSH GUI 生效，按 **`Alt+M`** 或点击会话顶栏记忆库徽章打开管理面板。
