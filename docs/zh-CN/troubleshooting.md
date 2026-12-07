# 故障排除

[English](../troubleshooting.md) | 简体中文

当错误提示提供**故障排除**时，打开该链接查看原因和恢复步骤。如果服务器不是由你运行的，请把本指南转给你的服务器管理员。

## 向 AI 助手求助

你可以把本页面、错误代码和应用版本交给 AI 助手，让它帮你把这些说明应用到你的环境中。复制下面的提示词并填写占位符：

```text
Help me troubleshoot Rakazo using this guide:
https://rakazo.com/docs/troubleshooting/

Error code: <code from the relevant section below>
App version: <version>
Installation method: <published Docker images, source, or other>
What I was doing: <action that failed>

Read the relevant section before recommending changes. Ask for any missing details.
Explain what each change does and how to verify it. Do not request passwords, API keys,
access tokens, cookies, or an entire .env file. Ask only for the specific non-secret
settings needed. Do not disable authentication or URL validation to bypass the error.
```

运行建议的命令之前请先检查。如果本指南没有解决错误，请[报告 bug](https://github.com/elie222/rakazo/issues)，并附上错误代码、版本、安装方式和复现步骤。提交前请先删除密钥和个人信息。

## MCP OAuth 重定向不匹配

**代码：** `MCP_OAUTH_REDIRECT_MISMATCH`

**消息：** “The sign-in address does not match this server's configuration.” 较早的版本显示 “MCP OAuth redirect URI is not allowed”。

应用使用浏览器中的地址来构建登录回调地址。API 只允许通过 `WEB_ORIGIN` 配置的回调地址。出现此错误说明这两个 URL 不一致；它发生在外部服务的登录流程开始之前。

1. 从浏览器地址中复制来源（origin）：协议、主机名和端口，不带路径。例如 `https://app.example.com` 或 `http://127.0.0.1:5173`。
2. 检查 API 实际生效的 `WEB_ORIGIN`。如果它就是预期的公开地址，请改用该地址打开 Rakazo。在这项检查中，`localhost` 和 `127.0.0.1` 是不同的，HTTP 和 HTTPS、不同的端口也是不同的。
3. 如果配置有误，把 `WEB_ORIGIN` 设为人们实际使用的地址。对于公开部署，使用它的 HTTPS 来源，并按[自托管指南](./self-host.md)的说明让 `BETTER_AUTH_URL` 和 `API_URL` 与之一致。对于本地源码开发，`API_URL` 仍然可以指向单独的 API 监听地址。
4. 使用更新后的环境重启 API。使用 Docker Compose 时，请用与安装时相同的 Compose 文件和环境文件重新创建 API 服务；仅重启现有容器不会更新它的环境。
5. 打开选定的地址并重新连接该集成。登录现在应该可以越过此错误继续进行。

如果你自己注册了 OAuth 客户端，它允许的重定向 URI 也必须与 `<WEB_ORIGIN>/mcp/oauth/callback` 一致。这是外部服务另外进行的一项检查；见 [MCP 服务器](./self-host-integrations.md#mcp-服务器)。
