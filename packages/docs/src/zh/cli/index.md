---
title: 命令行
audience: operator
order: 1
---

`infinia` 命令同时承担日常服务、云端服务的部署与插件工具链。共七个命令：

- [serve](serve) —— 启动后端（带或不带网页包）；旗标、环境变量与默认值。
- [插件命令](commands) —— 插件链：`init`、`validate`、`build`、`package`、`dev`，各自的参数与输出。
- [infinia cloud 命令](cloud) —— 部署账号、商店与官网托管服务：旗标、环境变量、邮件、种子与管理。
- [退出码](exit-codes) —— 所有命令共用的四个退出码，供脚本判断。
- [脚本化与 CI](scripting) —— 非交互用法与自动化中的断言点。

所有命令共享的约定：输出为英文、机器可读（结构化处为逐行 JSON），错误写 stderr 并带 `infinia:` 前缀，结果写 stdout。参数解析只用标准库——不引入 CLI 框架，因此行为在任何能跑 Node 的地方一致。

在新机器上最快的冒烟验证：

```sh
infinia serve --web
```

然后打开打印出的 loopback 地址。Ctrl-C（SIGINT）即可干净地停止服务。
