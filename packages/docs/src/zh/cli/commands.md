---
title: 插件命令
audience: operator
order: 2
---

五个插件命令都作用于一个插件目录。带清单字段的完整走查在[命令链](../plugin-dev/commands)；本页是旗标级参考。

- `infinia init <dir>` —— 生成插件骨架。旗标：`--name <展示名>`、`--id <插件id>`、`--transport stdio|http|sse`、`--yes`（非交互；此时必须显式给 `--id`）。逐行打印写出的每个文件路径。目标目录已存在则拒绝（空目录也算）。
- `infinia validate <dir>` —— 校验清单、入口与声明的资源。逐条打印行式 JSON 诊断；全部通过时只打印 `ok`。存在 error 级诊断退出码 1；目录不可读退出码 2。
- `infinia build <dir>` —— 先校验，再把规范化的包布局复制到 `--out <dir>`（默认 `<dir>/dist`）。打印复制路径。沿用 validate 的结论，校验不过就不会创建 `dist`。
- `infinia package <dir>` —— 先 build，再把布局打包为 `<id>-<version>.ipk`；`--out <file>` 改输出位置（默认插件根目录）。打印产物的绝对路径。
- `infinia dev <dir>` —— 校验，然后把绝对路径登记进 `<dataDir>/packages/dev.json`。旗标：`--data-dir <dir>` 指向别的数据目录；`--remove <id>` 改为删除登记。同 id 覆盖，新 id 追加。

新骨架的完整链路示例：

```sh
infinia init ./echo-plugin --yes --id app.infinia.echo
infinia validate ./echo-plugin
infinia build ./echo-plugin
infinia package ./echo-plugin
```

每步打印自己写了什么；四步全部退出码 0 后，`echo-plugin/app.infinia.echo-0.1.0.ipk` 就存在了，可以交给安装器。
