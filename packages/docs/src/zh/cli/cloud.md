---
title: infinia cloud 命令
audience: operator
order: 6
---

`infinia cloud` 部署 Infinia 的云端一侧：账号服务、插件商店（目录、下载、发布者接口）与官网托管——一个进程、一个端口。它是运维命令而不是插件工具，输出约定与其他命令一致（见[命令行](index)）。

## 启动了什么、数据目录里有什么

`infinia cloud serve` 一次性启动全部服务。数据目录里保存：

- `cloud/cloud.sqlite` —— 账号、包、版本、下载计数与审计日志；
- `cloud/keys/store-ed25519.json` —— 目录签名密钥，首次启动时生成，权限 `0600`；
- `cloud/packages/<包 id>/<版本>.ipk` —— 上传的包字节。

启动时打印两行：监听地址，以及一行 JSON 形式的商店公钥。客户端应用的信任表里要放的就是这把公钥。就绪判断：

```sh
curl http://127.0.0.1:24180/api/v1/health
```

服务从第一刻起就能应答 `GET /api/v1/site/config`——官网渲染的站点信息就来自这里。面向客户端的请求按来源地址限流：目录与下载至多每分钟 600 次，上传单文件至多 20 MiB，登录尝试按来源地址、以及按「来源地址 + 邮箱」分别节流；被限流的请求会收到还需等待多久。

## infinia cloud serve

- `--port <n>` —— 监听端口。缺省 24180。
- `--host <addr>` —— 绑定地址。缺省 `127.0.0.1`：本服务按设计只监听 loopback，远端流量交给反向代理。
- `--data-dir <dir>` —— 数据目录，与 [serve](serve) 相同：`$XDG_DATA_HOME/infinia` 或 `~/.local/share/infinia`。
- `--origin <url>` —— 用户看到的公开地址，例如 `https://infinia.app`。缺省 `http://127.0.0.1:<port>`。必须是 http/https 且不带路径、查询与片段的地址——否则按用法错误处理（退出码 1）。Cookie 的安全属性跟随这个地址的协议。
- `--web <dir>` —— 从该目录托管已构建的官网。目录不存在不是错误：服务照常只起接口。
- `--mail <target>` —— 邮件投递方式，见[邮件](#邮件)。
- `--releases <file>` —— 描述当前版本的 JSON 文件（`version`、`publishedAt` 与下载 `assets`），供官网下载页使用。
- `--docs-url <url>`、`--repository-url <url>`、`--support-email <addr>`、`--business-email <addr>` —— 官网展示的站点信息：文档、仓库与两个联系邮箱。
- `--trusted-proxies <list>` —— 允许以转发头指明客户端的代理清单，见下一节。
- `--trust-proxy` —— 旧版本留下的简写：信任回环与私网段的代理；与 `--trusted-proxies` 同时给出时后者优先。

每个旗标都有对应的环境变量缺省值：`INFINIA_CLOUD_PORT`、`INFINIA_CLOUD_DATA_DIR`、`INFINIA_CLOUD_ORIGIN`、`INFINIA_CLOUD_MAIL`、`INFINIA_CLOUD_RELEASES`、`INFINIA_CLOUD_DOCS_URL`、`INFINIA_CLOUD_REPOSITORY_URL`、`INFINIA_CLOUD_SUPPORT_EMAIL`、`INFINIA_CLOUD_BUSINESS_EMAIL` 与 `INFINIA_CLOUD_TRUSTED_PROXIES`。旗标优先于环境变量。

## 反向代理之后

在代理上终结 TLS，把 `--origin` 设为公网 https 地址，并传 `--trusted-proxies` 与代理自身的地址或网段，例如 `--trusted-proxies 10.5.30.5/32`。限流与审计记录的来源地址恒为套接字对端，除非对端命中这份清单——此时 `CF-Connecting-IP` 与 `X-Forwarded-For` 才能指明客户端（取受信代理追加的最右一项；客户端自带的左一项永远赢不了，其他对端伪造的 CDN 头一律忽略）。不给清单时，每个请求的来源地址都是代理自己的，登录与目录的限流会把所有用户算作同一个地址。清单条目不是合法 IP/CIDR 时按用法错误处理（退出码 1）。这份清单只改变请求来源的判读——Cookie 的安全属性仍然跟随 `--origin` 的协议。

## 邮件

- `--mail smtp://user:pass@host:port` —— 经 SMTP 投递。
- `--mail log` —— 把邮件写进日志（标准错误输出）；开发时的实际选择。新注册的账号照常需要验证，验证与找回链接都在日志里。
- 不设置 —— 完全不发信：邮箱验证与找回口令会应答「邮件未配置」，新注册的账号直接视为已验证。

邮件里的链接指向配置的公开地址，所以该地址必须能被用户的浏览器访问。

## 种子、公钥与管理

其余命令直接读写 `cloud/cloud.sqlite`，不启动监听。`serve` 与它们共用同一个数据目录时，它们最多等 5 秒数据库锁；超时即失败，退出码 2。

- `infinia cloud seed` —— 保证有一个管理员账号（并开通发布者能力），并导入包。旗标：`--data-dir <dir>`；`--packages <dir>` 把目录里每个 `.ipk` 导入成一个在架的包（用清单的名称与描述，分类 "other"），已导入的跳过；不带 `--packages` 时导入三个官方包（`app.infinia.git-helper`、`app.infinia.text-tools`、`app.infinia.writing-kit`）。`--email <addr>` 缺省 `official@infinia.local`；`--password` 缺省为随机值，只打印一次。每个包打印一行：`seeded <包 id>@<版本>` 或 `skipped <包 id>@<版本>`。
- `infinia cloud keys show` —— 打印一行 JSON `{"keyId":"k_…","publicKey":"…"}`：客户端把它填进[商店设置](../plugin-dev/store#商店设置)。
- `infinia cloud admin list` —— 每个包一行（含全部状态）：`<包 id>`、`<状态>`（`draft`、`published` 或 `suspended`）、`<所有者邮箱>`、`<下载数>`，以制表符分隔。
- `infinia cloud admin suspend <包 id>` 与 `infinia cloud admin reinstate <包 id>` —— 把包从目录里撤下，或把被停用的包退回草稿。包不存在是运行期错误，退出码 2。
- `infinia cloud admin grant-admin <邮箱>` —— 把账号升为管理员。账号不存在是运行期错误，退出码 2。
- `infinia cloud audit` —— 审计记录，新的在前：`<时间>`、`<动作>`、`<账号 id 或 ->`、`<来源地址 或 ->`，以制表符分隔。内容涵盖登录成功与失败、注册、退出、吊销设备、授权同意与拒绝、发布者变更、刷新令牌重放等。`--limit <n>` 限制输出行数——缺省 50，允许 1–1000，越界按用法错误处理。

## 托管官网

把 `--web` 指向官网构建产物；官网与接口共用同一个地址，登录、应用授权与发布都不需要第二套部署。`--docs-url`、`--repository-url`、`--support-email` 与 `--business-email` 填充官网页脚与联系地址，`--releases` 供下载页使用——它是一个形如下文的 JSON 文件：

```json
{
  "version": "1.2.3",
  "publishedAt": "2026-12-12",
  "assets": { "macos-arm64": "https://infinia.app/downloads/infinia-1.2.3.dmg" }
}
```

容器部署：用 `INFINIA_CLOUD_*` 环境变量代替旗标，把数据目录放在挂载的卷上，前面按上文放置反向代理。然后你网络里的客户端应用需要填好[「云服务」卡](../configuration/account#自托管云服务卡)的三个字段。

## 退出码与常见故障

所有命令共用同一套退出码（见[退出码](exit-codes)）：

- **0** —— 成功；`serve` 下按 Ctrl-C 也是干净地退出 0。
- **1** —— 用法错误：未知子命令、地址带路径、查询或片段，或 `--limit` 超出 1–1000。
- **2** —— 运行期错误：`suspend`/`reinstate` 遇到不存在的包、`grant-admin` 遇到不存在的账号，或 `serve` 运行中数据库锁超时。

常见的第一步排查：端口已被占用（换一个 `--port`）；迁到代理之后页面或邮件里的地址不对（`--origin` 同时决定两者）；客户端报签名无效（信任表里必须有启动时打印的那个 `keyId`——见[商店页的设置](../plugin-dev/store#还没有连接到插件商店)）。
