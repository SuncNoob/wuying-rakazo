# Connect a model with a token

[English](./model-tokens.md) | [简体中文](./zh-CN/model-tokens.md)

Bots need a model to think with. If you have a token (an API key) from any model platform or
gateway that speaks the OpenAI API, **OpenAI-compatible** is the choice that fits: it takes the
service's address, your token and a model name, and nothing else.

## Where to enter it

- **Right after you sign up**, on **Connect a model**: under **Provider**, choose the first option,
  **OpenAI-compatible (any token gateway)**.
- **Later**, in **Settings → Models**: choose **Add provider**, then **OpenAI-compatible**.

## The three fields

| Field          | What goes in it                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Server URL** | The service's API address, usually ending in `/v1`. Use the address from the service's own documentation, not its website's address. |
| **API key**    | The token the service gave you, often starting with `sk-`. Leave it empty only for a server that needs none.                         |
| **Model**      | The model's exact name. Once the address and key are in, the service's models are listed and you pick one.                           |

Then choose **Continue**; in Settings, save the connection. The token is stored encrypted.

> [!NOTE]
> A connection that sends a key must use an `https://` address.

## Addresses of common services

These are the OpenAI-compatible addresses the services publish. Check the service's documentation
if one stops working; the model list comes from the service itself.

| Service                           | Server URL                                          |
| --------------------------------- | --------------------------------------------------- |
| Alibaba Cloud Model Studio (百炼) | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| DeepSeek                          | `https://api.deepseek.com/v1`                       |
| Moonshot AI (Kimi)                | `https://api.moonshot.cn/v1`                        |
| Zhipu AI (智谱)                   | `https://open.bigmodel.cn/api/paas/v4`              |
| Volcano Engine Ark (火山方舟)     | `https://ark.cn-beijing.volces.com/api/v3`          |
| SiliconFlow (硅基流动)            | `https://api.siliconflow.cn/v1`                     |
| OpenRouter                        | `https://openrouter.ai/api/v1`                      |
| A gateway you or your team run    | `https://<your gateway>/v1`                         |

Several of these also appear by name in the provider list. Choosing the named entry or
**OpenAI-compatible** with the address above gives the same result.

## When no models are listed

Some gateways do not publish a model list. Type the model's exact name, as the service's console
shows it, into **Model**. If the name is wrong, the bot's reply fails and shows the service's own
error.

## When it does not connect

| What you see                                    | Cause and fix                                                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| An authentication error (401, "invalid API key") | The token is wrong, expired, or belongs to another service. Copy it again from the service's console.           |
| "Not found" (404)                               | The address is not the API address. It usually needs `/v1` at the end (see the table above for exceptions).      |
| "Could not reach this model server"             | The address is mistyped, or the service is unreachable from the Rakazo server's network.                        |
| A message that the endpoint must use HTTPS      | Change `http://` to `https://`. Plain HTTP is accepted only without a key, on a private address a self-hosted deployment has opted into. |
| A region error from OpenAI or Anthropic         | That provider does not serve the region the Rakazo server runs in. Use a service available there.               |

## After connecting

- **Settings → Models** shows the connection under **Providers**. Open it to enable more of the
  service's models or to replace the token.
- **Main model** is what every bot uses. Add a fallback so work continues when the main model is
  rate limited. See [Models](./models.md).
- A bot that works on a computer's screen needs a model that reads images. For a compatible
  connection, open the model under its provider and turn on **Supports images** if the model has
  vision.
- For a server that speaks the OpenAI Responses or Anthropic Messages protocol instead, set
  **Protocol** under **Advanced** in Settings.

Running your own model server (Ollama, vLLM) with a self-hosted Rakazo is covered in
[Self-hosting: models](./self-host-models.md).
