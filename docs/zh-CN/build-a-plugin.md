# 构建插件

[English](../build-a-plugin.md) | 简体中文

## 大多数插件封装一个 MCP 服务器

托管你的工具，用两个 JSON 文件描述连接，然后把它们发布到公开的 GitHub 仓库。Rakazo 读取插件文件；它从不运行仓库中的代码。从 [MCP 服务器示例（英文）](../../examples/plugins/mcp-server/README.md)开始。

### 1. 托管你的服务器

把你的 MCP 服务器部署在公开的 HTTPS URL 上。插件不支持本地 `stdio` 服务器、localhost 和私有网络端点。只包含服务器代码的仓库不是可安装的插件。

### 2. 创建插件文件

把这两个文件放在仓库根目录，或一起放在某个文件夹中：

```text
mcp-server/
├── plugin.json
└── mcp.json
```

`plugin.json`：

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json",
  "name": "mcp-server",
  "version": "1.0.0",
  "description": "Search documentation through a hosted MCP server."
}
```

`mcp.json`：

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.1.0/mcp.schema.json",
  "mcpServers": {
    "docs": {
      "type": "streamable-http",
      "url": "https://mcp.example.com/mcp"
    }
  }
}
```

把示例 URL 替换为你已部署的端点；它只是占位符，不是正在运行的服务器。每个具名服务器都会成为一个单独的连接。支持 `streamable-http` 和 `sse`。MCP 的 `$schema` 版本必须与插件的 `$schema` 版本一致。

清单文件要求有 `$schema` 和 `name`。名称由 1–64 个小写字母、数字、点或连字符组成，以字母或数字开头和结尾，且不能包含 `--` 或 `..`。`version` 和 `description` 是可选的，`author`（`name`、`email`、`url`）、`homepage`、`repository`、`license` 和 `keywords`（字符串数组）也是如此。

### 认证

MCP 服务器条目只接受 `type`、`url` 和可选的 `headers`（HTTP 请求头名称到字符串值的映射）。请求头只用于非机密配置，例如 `"headers": { "X-Docs-Collection": "public" }`。切勿在这些文件中发布凭据，也不要把凭据放进端点 URL。

- **OAuth：** 用户在已安装的服务器上选择 **登录**，并在浏览器中授权。Rakazo 会从服务器发现 OAuth 配置；插件文件中不应有任何 OAuth 字段。如果动态客户端注册不可用，用户可以在 **管理 MCP 服务器** → 编辑该服务器 → **高级** 下提供自己已注册的客户端 ID 和可选的密钥。
- **API 密钥或 Bearer 令牌：** 用户打开 **集成** → **+** → **管理 MCP 服务器**，编辑已安装的服务器，并展开 **高级**。Bearer 令牌使用 **访问令牌（可选）**，自定义请求头使用 **请求头名称** / **请求头值**。
- **公开工具：** 无需认证的服务器可以立即使用。

没有插件密钥声明或设置表单。`${VAR}` 占位符会被拒绝，不会被展开，也不会变成提示。请在 README 中说明认证要求。

### 3. 添加可选的技能

技能可以教 Bot 何时以及如何使用你的工具。添加 `skills/search-docs/SKILL.md`：

```markdown
---
name: search-docs
description: Search the connected documentation server. Use when the user asks how a documented feature works or wants a source for an answer.
---

1. Search the documentation server's tools for the user's topic.
2. Read relevant results before answering and link the sources returned by the server.
3. If the server needs authentication, ask the user to connect it in Integrations.
```

请使用你的服务器实际提供的工具名称和工作流程。技能要求有非空的 YAML `name`（最多 80 个字符）和 `description`（最多 2000 个字符）。技能名称要彼此不同，也要与 Rakazo 的内置技能不同。

### 4. 在 Rakazo 中测试

1. 把插件文件发布到公开的 GitHub 仓库。不支持以私有仓库和本地文件夹作为来源。
2. 打开 **集成**，选择 **+** → **来自 GitHub**，粘贴仓库 URL，然后选择 **预览**。如果是文件夹，使用 `https://github.com/example/plugins/tree/main/mcp-server`。
3. 检查预览中的服务器、技能和被跳过的部分。选择 **连接** 来安装连接器；如果包含技能，在“技能”部分选择 **添加技能**。
4. 如有需要请登录。选中一个 Bot 后，为该服务器选择 **用于此 Bot**，然后让 Bot 调用一个真实的工具。验证得到了有用的结果，以及配套技能（如有）是否正常。

提交之前先修复被跳过的部分。配置有效并不能证明工具调用或登录可以正常工作。已安装的内容固定在某个提交上；如果文件在预览期间发生变化，请重新预览。

### 5. 提交到市场

1. 打开[提交插件](https://rakazo.com/plugins/submit/)，“集成”中也有该链接。
2. 填写你的电子邮件、插件名称、HTTPS 的 logo URL、公开的 GitHub 仓库或文件夹 URL、描述和测试说明。网站 URL 是可选的。
3. 说明如何在不包含真实凭据的情况下试用工具和认证。勾选 **我已在 Rakazo 中测试此插件，它可以正常工作（I've tested this plugin in Rakazo and it works）**，然后选择 **提交插件（Submit plugin）**。

每份提交都会经过审核，结果会通过电子邮件发送给你。批准时会检查插件预览和远程端点的安全性，要求至少有一个技能或 MCP 服务器，并拒绝不受支持或无效的部分。批准结果会列出所审核的确切提交；之后的推送不会自动更新上架信息。请测试更改并通过同一表单重新提交。[提交 API 参考](https://rakazo.com/plugins/submit.md)介绍了如何通过 API 提交。

## 仅含技能的插件

对于不含工具的插件，请复制 [hello world 示例（英文）](../../examples/plugins/hello-world/README.md)。保留 `plugin.json` 和至少一个 `skills/<name>/SKILL.md`；省略 `mcp.json`。通过同样的 GitHub 流程发布并预览它，选择 **添加**，然后用 Bot 试用该技能。通过同一个市场表单提交。

可选的 `commands/<name>.md` 文件会成为通过 `/name` 调用的技能；`$ARGUMENTS` 是命令之后的文本。可选的 `agents/<name>.md` 文件使用技能式的 frontmatter，并成为指示 Bot 调用 `run_subagent` 的技能。

## 兼容性与更新

Rakazo 也能读取 Agent Plugins 1.0.0 以及旧版的 `.cursor-plugin/plugin.json` 或 `.grok-plugin/plugin.json` 清单。旧版格式使用 `mcp.json` 或 `.mcp.json`，并且还接受 `http` 作为 `streamable-http` 的别名。组件位置是固定的；清单字段不能改变它们的位置。

不支持编辑器钩子、规则、自动化、本地 MCP 执行，以及技能脚本或二进制文件。`SKILL.md` 旁边的文本参考文件可以随它一起安装；符号链接和子模块则不能。请保持插件精简：最多拉取 200 个组件文件，每个文件最多 100,000 字节，总计最多 4,000,000 字节。每个技能最多允许 40 个参考文件，总计 400,000 字节。

已有的安装保持固定版本。要测试更新，请移除已安装的插件，再从更新后的来源重新安装。仅更改 `version` 不会更新已安装的插件。
