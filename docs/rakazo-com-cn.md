# Quick start on rakazo.com.cn

[English](./rakazo-com-cn.md) | [简体中文](./zh-CN/rakazo-com-cn.md)

[rakazo.com.cn](https://rakazo.com.cn) runs the Wuying edition of Rakazo: persistent AI bots, each
with its own chats, memory and routines, that use Alibaba Cloud Wuying cloud computers as their
computers. Four steps take you from signing up to a bot at work.

## 1. Sign up

Open [rakazo.com.cn](https://rakazo.com.cn), create an account and sign in.

## 2. Connect a model

The first page after signing up is **Connect a model**. The site includes no model of its own; you
bring yours.

With a token (an API key) from a model platform or gateway, choose the first option under
**Provider**, **OpenAI-compatible (any token gateway)**, enter the service's address, your token and
a model name, and choose **Continue**. [Connect a model with a token](./model-tokens.md) explains
each field, lists the addresses of common services, and says what to do when it does not connect.

To change the model or add a fallback later, open **Settings → Models**. See [Models](./models.md).

## 3. Talk to your first bot

Once a model is connected, Rakazo creates your first bot and opens its chat. Tell it its job in plain
words; it asks for anything else it needs. For another one, choose **New bot**. More in
[Bots and chats](./bots-and-chats.md).

## 4. Let the bot use a cloud computer

A bot needs a computer to run commands, work with files, and open a browser or desktop programs. It
starts one when it needs it. The **Computer** section of the bot's panel shows the live screen, and
you can take control when something needs you, such as signing in to a site, then hand it back.

The site comes with shared Wuying cloud computers that work as soon as you sign up.

> [!WARNING]
> Every account that uses a shared cloud computer works under the same system account on it: files,
> screen, keyboard and mouse, and the command environment are visible to each other. Do not keep
> private files there or sign in to personal accounts. For private work, add a cloud computer of
> your own.

To add your own Wuying cloud computer, open **Settings → Computer**, choose **+**, and enter the
desktop ID, the end user's convenience account, the region, and a RAM user's AccessKey. Once an
account has more than one computer to choose from, **Runs on** appears under **Computer** in the bot's
panel and sets which one that bot uses. [Wuying cloud computers](./wuying-computers.md) covers what
to prepare, the permissions the AccessKey needs, Linux desktops and known limits.

Only one person can watch a cloud computer's screen at a time: opening it in another browser or in
the Wuying client disconnects this one.

## Next

- [Routines](./routines.md): have a bot work on a schedule, such as "every weekday at 8am, summarize
  my new email".
- [Connect apps](./integrations.md): the apps you already use, or an MCP server.
- [Skills](./skills.md) and [Memory](./memory.md): teach a bot how you do things and what you prefer.
- [Approvals](./approvals.md): decide what a bot must ask before doing.
- [Groups and teamwork](./groups.md): put several bots in one group to share the work.
- [Chat apps](./messaging-apps.md): talk to a bot from the messaging apps you use.
- [Troubleshooting](./troubleshooting.md).

## Where the site differs from the docs

The docs describe everything Rakazo can do. The site offers part of it:

- Web only; there is no mobile app.
- No Rakazo credits or subscription billing; you connect your own model.
- Computers are Wuying cloud computers. Docker computers and "use your own computer" do not apply.

## Run your own

This edition is open source. See [Self-hosting](./self-host.md) to deploy it on your own server and
[Wuying cloud computers](./wuying-computers.md) to connect a desktop.
