# API、MCP 和 CLI

[English](../bot-api.md) | 简体中文

通过脚本和其他智能体把工作交给你的 Bot。API 密钥代表你行事：它可以使用你能使用的 Bot，范围涵盖你所属的每个空间，除此之外不能访问你账户中的任何其他内容。

示例使用 `https://rakazo.example.com` 表示你打开 Rakazo 的地址。请替换为你自己的地址。

## API 密钥

在 **设置** 中的 **API 密钥** 下，选择 **创建密钥** 并为其命名。Rakazo 会要求你确认是本人，然后只显示一次密钥。请在此时复制：Rakazo 只保存哈希值。

以 `Authorization: Bearer <key>` 的形式发送密钥。在同一位置删除密钥，即可立刻让所有使用它的程序停止工作。每个密钥每分钟可发出 60 个请求；超出后，响应为 `429`，并带有 `Retry-After` 响应头。

## 对话如何运作

每个 Bot 与你保持一个对话，就是你在应用中看到的同一个对话，并拥有自己的记忆。每个请求都会向该对话添加一条消息，并像来自应用的消息一样启动 Bot 的一轮处理，因此你可以在任何设备上查看并介入。只发送新内容：客户端重复发送的早先消息已经在对话中了。

需要你参与的一轮（例如审批或提问）会以 `needs_input` 状态等待。用后续消息回答问题；在应用中批准或拒绝操作。

## OpenAI 兼容端点

用你的密钥把任意 OpenAI SDK 指向 `https://rakazo.example.com/api/v1`。模型就是你的 Bot：`GET /models` 会列出它们，`model` 接受 Bot 的 id 或其确切名称。

```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://rakazo.example.com/api/v1",
  apiKey: process.env.RAKAZO_API_KEY,
});

const stream = await client.chat.completions.create({
  model: "Research", // a bot's name or id
  messages: [
    { role: "user", content: "Watch r/LocalLLaMA for new model releases and tell me daily." },
  ],
  stream: true,
});
for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? "");
```

`POST /chat/completions` 读取最后一条 `user` 消息，并忽略采样设置：Bot 使用为它设置的模型。流式传输会在 Bot 发出每条回复时将其发送。响应带有 `x-rakazo-task-id` 响应头，因此较长的一轮可以通过下文的任务 API 跟踪。非流式请求会在该轮告一段落后返回，或在 15 分钟后带着 Bot 到目前为止所说的内容返回，并标记为 `finish_reason: "length"`；无论哪种情况，Bot 都会继续工作。失败或被取消的一轮会以错误作答，在流式传输中则作为最后一个事件。令牌计数报告为零。

## 任务

对于耗时较长的工作，可以启动一个任务，之后再回来取结果。

| 请求                                                            | 作用                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| `POST /api/v1/tasks`，带 `{ "bot", "input", "callback_url"? }`  | 启动任务                                               |
| `GET /api/v1/tasks/<id>`                                        | 读取任务                                               |
| `GET /api/v1/tasks/<id>/events`                                 | 以服务器发送的 `task` 事件流式返回，直到任务告一段落   |
| `POST /api/v1/tasks/<id>/messages`，带 `{ "input" }`            | 发送后续消息，例如回答                                 |

对已结束任务的后续消息会启动一个新任务。响应是该消息所进入的任务，因此请跟踪它的 `id`；第一个任务上的回调也会报告新任务。

任务读取结果如下：

```json
{
  "id": "…",
  "object": "task",
  "bot_id": "…",
  "status": "working",
  "output": "The bot's replies so far",
  "question": null,
  "error": null,
  "created_at": "…",
  "updated_at": "…"
}
```

`status` 为 `working`、`needs_input`、`completed`、`failed` 或 `cancelled`。`question` 是 Bot 在需要输入时提出的问题。

### 回调

提供 HTTPS 的 `callback_url` 后，每当任务完成、失败、被取消或需要输入时，Rakazo 都会向该地址 POST `{ "type": "task.settled", "id": "…", "task": { … } }`。`id`（同时以 `x-rakazo-delivery` 请求头发送）标识该状态，在投递重试时保持不变，因此请丢弃你已经处理过的投递。回调最多携带最新的 65,536 个字符的输出，被截断时带有 `"truncated": true`；要获取全部内容请读取任务。

创建响应中包含一个 `callback_secret`，只显示一次。同一个 API 密钥发往同一地址的每个任务都使用同一个回调密钥；新的 API 密钥会得到新的回调密钥。每个回调都带有 `x-rakazo-signature: t=<unix seconds>,v1=<signature>`，其中签名是用该回调密钥对 `<t>.<raw body>` 计算的十六进制 HMAC-SHA256。请校验它，并拒绝过旧的 `t`。投递失败会按退避策略重试。地址必须是公网地址：私有地址和本地地址会被拒绝。

## MCP 服务器

`https://rakazo.example.com/api/mcp` 是一个 Streamable HTTP MCP 服务器。把该 URL 添加到支持 OAuth 的 MCP 客户端，然后登录 Rakazo 并批准其访问你的 Bot。OAuth 可用于 HTTPS，以及本地开发时的 HTTP 回环地址。

在 **设置 → 通用 → MCP 客户端** 下断开已登录的客户端。

你也可以使用 API 密钥。对于接受 JSON 配置的客户端：

```json
{
  "mcpServers": {
    "rakazo": {
      "type": "http",
      "url": "https://rakazo.example.com/api/mcp",
      "headers": { "Authorization": "Bearer <your key>" }
    }
  }
}
```

它的工具有 `list_bots`、`create_task`、`get_task` 和 `send_task_message`。任务工具在返回之前最多等待 `wait_seconds`（默认 60）秒，等任务告一段落。

## CLI

Rakazo CLI 让你在终端中与 Bot 对话并委派任务。使用 Node.js 24 或更高版本安装 [npm 上的 `@rakazo/cli`](https://www.npmjs.com/package/@rakazo/cli)。

```sh
npm install --global @rakazo/cli
```

```sh
rakazo login --url https://rakazo.example.com   # asks for the key, saves both
rakazo bots
rakazo chat Research "What changed on our pricing page this week?"
rakazo task create Research "Watch for new model releases and report daily" --wait
rakazo task wait <task id>
rakazo task send <task id> "Yes, post it"
```

`RAKAZO_URL` 和 `RAKAZO_API_KEY` 会覆盖已保存的登录信息。添加 `--json` 可获得机器可读的输出。

### 从源码构建

在仓库的检出目录中运行：

```sh
pnpm install
pnpm --filter @rakazo/cli build
alias rakazo="node $PWD/apps/cli/dist/rakazo.js"
```
