---
title: 脚本化与 CI
audience: operator
order: 5
---

## 默认非交互

stdin 不是终端时，`infinia init` 表现得如同传了 `--yes`：骨架各项取缺省，而 `--id` 变为必填（脚本不允许依赖隐式命名）。因此整条链路在 CI 里无需额外旗标：

```sh
infinia init ./p --yes --id app.infinia.p \
  && infinia validate ./p \
  && infinia build ./p \
  && infinia package ./p
```

按退出码断言（见[退出码](exit-codes)）——0 即最后一条命令打印的路径上产物已生成。

## 读取结构化输出

`validate` 每条诊断输出一个 JSON 对象，CI 步骤可以按 code 过滤：

```sh
infinia validate ./p | grep -c '"code"'
```

警告与错误只差在内容；通过与否看退出码，JSON 用于报告。

## 在自动化里跑服务端

提供 `INFINIA_TOKEN`（可再加[环境变量](../configuration/environment)里的提供商种子变量），然后轮询 [serve](serve) 一节的健康检查端点等待就绪——健康检查回答 ok 即服务就绪。用 `--workspace` 指向一个准备好的目录，文件工具从第一个请求起就有绑定的根。要在该服务端上做本地插件开发，`infinia dev` 可以只登记源码目录而不用重新打包。
