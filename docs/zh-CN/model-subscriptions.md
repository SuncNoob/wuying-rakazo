# 模型订阅

[English](../model-subscriptions.md) | 简体中文

能否使用你已经付费的 AI 套餐？这取决于套餐：有些支持连接 Rakazo，有些只涵盖提供商自己的应用。订阅配额和 API 计费通常是分开的。

## ChatGPT

**可以，通过 ChatGPT 登录。** 打开 **设置 → 模型**，找到 **OpenAI Codex**，选择 **使用 ChatGPT 登录（Sign in with ChatGPT）**。你需要一个符合条件且有可用 Codex 用量的套餐。可用模型可能与 ChatGPT 应用中的不同。

改为连接 **OpenAI API 密钥** 则使用单独的 API 计费，而不是你的订阅配额。见 [OpenAI 官方身份验证文档](https://learn.chatgpt.com/docs/auth#openai-authentication)。

## Claude

**可以，通过 Claude 登录。** 打开 **设置 → 模型**，找到 **Anthropic**，选择 **使用 Claude 登录（Sign in with Claude）**。你需要 Claude Pro 或 Max 套餐。用量计入你套餐的限额。

改为连接 **Anthropic API 密钥** 则使用单独的 API 计费，而不是你的订阅配额。

你的使用仍受 Anthropic 条款约束，包括其[身份验证与凭据规则](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)。

如果你为自己从源码检出自托管，还可以通过官方的 [Claude Code CLI](./self-host-models.md#claude-code-cli) 运行模型，该 CLI 在主机上用你自己的账户登录。

## OpenCode

**可以，用于编码智能体工作负载，通过 OpenCode Go API 密钥。** 在 **设置 → 模型** 中，在 **添加提供商** 下找到 **OpenCode Go**，选择 **连接 API 密钥**，粘贴你的 OpenCode 密钥。

Go 面向编码智能体流量，包括兼容的第三方编码智能体。将它用于你 Bot 的工作流之前，请查看 [OpenCode 的使用规则和限制](https://opencode.ai/docs/console/go/)。

**OpenCode Zen / 按量付费** 则使用 **OpenCode** 提供商。连接它的 API 密钥；用量从你的 OpenCode 额度余额中扣除，而不是 Go 的配额。它的免费档对话模型需要 OpenCode 应用，不作为连接提供。见 [OpenCode 的模型文档](https://opencode.ai/docs/console/models/)。

如果你为自己从源码检出运行 Rakazo，你的 Bot 还可以通过官方的 [OpenCode CLI](./self-host-models.md#opencode-cli) 运行，它可以使用其免费模型以及你在那里登录的套餐。

## 其他订阅

连接或购买之前，请核实具体的套餐：

- **Gemini：** API 密钥使用 Gemini API 自己的[计费档位和限制](https://ai.google.dev/gemini-api/docs/billing)。不要假定 Google AI 应用的订阅会为 API 请求付费。如果你为自己从源码检出运行 Rakazo，涵盖 Antigravity 的 Google 套餐可以通过官方的 [Antigravity CLI](./self-host-models.md#antigravity-cli) 运行你的 Bot。
- **Kimi：** Code 会员和 Moonshot 的通用 API 使用不同的密钥、端点和计费。请查看 [Kimi 账户文档](https://www.kimi.ai/help/kimi-code/faq)了解你的套餐。
- **Copilot、Grok 及其他编码套餐：** 请查看提供商当前的条款、符合条件的客户端和包含的模型。仅有登录选项并不代表获准用于所有 Rakazo 工作负载。

你既需要 Rakazo 支持的连接，也需要提供商对你预期用途的许可。对于兼容 API，请参阅[模型](./models.md)中关于自定义服务器连接的说明。

## 计费与限制

连接你自己的账户时，适用你的提供商的配额、收费和速率限制。这不会增加 Rakazo 模型额度，也不会更改你的 Rakazo 托管方案。

当你的订阅达到限制时，[备用模型](./models.md#主模型与备用模型)可以使用单独计费的连接。见[账户与账单](./account.md)。
