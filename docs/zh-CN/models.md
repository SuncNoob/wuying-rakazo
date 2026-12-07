# 模型

[English](../models.md) | 简体中文

选择你的 Bot 用哪些 AI 模型思考：使用你自己的订阅、你自己的 API 密钥，或你自己运行的模型。

## 连接提供商

打开 **设置 → 模型**。在 **添加提供商** 下，选择一个提供商并连接：

- **使用 ChatGPT 登录（Sign in with ChatGPT）**：使用符合条件的套餐中的 Codex 配额。
- **连接 API 密钥**：适用于 OpenAI、Anthropic、Google、OpenRouter 及许多其他提供商。
- **OpenAI 兼容服务器 URL**：适用于你自己托管的模型，例如在你自己机器上运行的 Ollama 或 vLLM。粘贴地址后会自动发现其中的模型；选择一个。如果没有发现任何模型，选择 **重试**。在 **高级** 下可以设置协议和自定义请求头。连接后，在提供商下打开该模型，设置其 **上下文限制**、**支持图片** 和 **支持思考（Supports thinking）**。

对于项目级连接，请在 API 密钥旁输入 **项目 ID** 和 **区域**。使用你的模型可用的区域；表单默认填入 `global`。这些设置属于各个连接，在检查密钥和运行 Bot 时都会用到。

已连接的提供商列在 **提供商** 下，并在每个[空间](./spaces.md)中可用。

有 ChatGPT、Claude、OpenCode 或其他套餐？请参阅[模型订阅](./model-subscriptions.md)，了解连接方式、单独的 API 计费和提供商限制。

> [!NOTE]
> 在 rakazo.com 上可以跳过这一步，选择 **使用 Rakazo 额度**，其中包含每月模型额度。见[账户与账单](./account.md)。

## 主模型与备用模型

**主模型** 是每个 Bot 默认使用的模型，除非你另行选择。选择 **添加备用模型** 可列出备用模型；如果主模型失败或达到限制，Bot 会改用下一个。**上移** 和 **下移** 用于调整顺序。

每个模型都有 **思考** 等级，从 **最低** 到 **最大**。思考等级越高，速度越慢、费用越高，但有助于完成困难的多步骤工作。

## 审批模型

**审批模型** 是在审批设为 **自动** 时检查 Bot 操作的模型。快速、便宜的模型很适合这里。见[审批](./approvals.md)。

## 按 Bot 和按例行任务设置

要给某个 Bot 使用不同的模型，打开它的设置，展开 **设置**（移动端为 **高级**），选择它的 **模型** 和 **思考**。[例行任务](./routines.md)也可以有自己的模型，例如用更便宜的模型做简单的每日检查。

> [!TIP]
> 使用电脑屏幕的 Bot 需要能读取图片的模型。不能读取的模型在选择器中标有 **无法读取图像**。

## 用量

在网页端和桌面端，**设置 → 用量** 按模型显示运行次数、Token 数和费用。在移动端，**设置** 显示 **用量** 摘要。要查看按模型的明细，在 Bot 对话的草稿开头输入 `/`，然后选择 **设置：用量**。

## 兼容服务器的通信协议

OpenAI 兼容连接默认使用 Chat Completions。对于提供其他协议的端点，共享的 `models/connect` RPC 可在 `provider: "openai-compatible"`、`baseUrl` 和 `modelId` 之外接受 `apiProtocol: "responses"`（OpenAI Responses API）或 `apiProtocol: "anthropic-messages"`（Anthropic Messages API）。使用 `apiProtocol: "chat-completions"` 可切换回来。连接自定义服务器 URL 时，设置界面会以 **协议** 提供同样的选择。这项可选的 API 设置只作用于一个已保存的连接；它不会更改其他连接，也不需要环境变量。通过 API 更改 base URL 而不指定协议，会将其重置为 Chat Completions。Anthropic Messages 通过 Anthropic 自己的请求头传递密钥，并向 `/v1/messages` 发送请求，因此 base URL 保持为服务器根地址，带不带 `/v1` 均可。同样的私有端点主动启用、HTTPS、重定向和自定义请求头检查适用于每一种协议。
