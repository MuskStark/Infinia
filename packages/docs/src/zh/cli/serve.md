---
title: infinia serve
audience: operator
order: 3
---

`infinia serve` 组装并启动整个后端：HTTP API、事件流，以及在有产物时静态托管网页应用。

## 旗标

- `--port <n>` —— 监听端口，1–65535 的整数。缺省取 `INFINIA_PORT`，再缺省 24058。
- `--host <addr>` —— 绑定地址。默认 `127.0.0.1`；本服务按设计就是 loopback 服务。
- `--data-dir <dir>` —— 数据目录。默认 `$XDG_DATA_HOME/infinia` 或 `~/.local/share/infinia`。
- `--workspace <dir>` —— 启动即绑定该工作区根。目录必须已存在（否则启动失败）；不带旗标时取 `INFINIA_WORKSPACE`，两者皆无则工作区保持未绑定。
- `--web` —— 同时托管已构建的网页包。产物缺失不是错误：API 照常启动，只是没有网页层。

`infinia --web`（不带子命令）等价于 `infinia serve --web`。

## 环境变量

`INFINIA_TOKEN` 必须设为非空值——缺失即拒绝启动（fail-closed；健康检查之外的每个路由都要它作为 bearer 令牌）。`INFINIA_CORS_EXTRA_ORIGINS` 以逗号分隔追加浏览器允许的精确 origin。提供商种子变量见[环境变量](../configuration/environment)。

## 就绪判断

端口能应答即启动完成：

```sh
curl http://127.0.0.1:24058/api/v1/health
```

`{"status":"ok","version":"…"}` 即就绪。Ctrl-C 干净地停止进程。
