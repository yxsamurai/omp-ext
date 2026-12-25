# omp-ext

[Oh My Pi](https://github.com/can1357/oh-my-pi) 扩展集。目前包含 **turn-diff**：每轮对话结束后，在终端显示本轮新增、修改和删除的文件及行数。它比较工具调用前后的文件快照，不依赖 Git，也不会把此前已有的修改算进本轮。

## 一键安装

先安装 Oh My Pi 和 [Bun](https://bun.sh/)。在仓库根目录运行：

```sh
bun run install.ts
```

脚本按锁文件安装依赖，将扩展打包到 `~/.omp/agent/extensions/turn-diff.js`。如设置了 `PI_CODING_AGENT_DIR` 或 `PI_CONFIG_DIR`，脚本按该顺序优先使用对应目录。安装后重启 omp，输入 `/diff`；还没有记录时会显示「本会话暂无文件变更」。

更新时拉取最新代码并重新运行安装命令。卸载时删除安装脚本输出的 `turn-diff.js`，再重启 omp。卸载不删除历史快照。

## 查看差异

| 命令 | 用途 |
| --- | --- |
| `/diff` | 查看最近一次有文件变更的轮次 |
| `/diff history` | 选择当前会话的历史轮次 |
| `/diff all` | 查看当前会话记录的累计净变更 |
| `/diff open` | 用 VS Code 对比最近一次变更中的文件 |
| `/diff clear` | 确认后删除当前会话的快照和对比副本，不改动项目文件 |

VS Code 仅在外部对比时需要。Windows 下使用默认安装位置，其他系统需能在终端运行 `code`。

## 记录范围与隐私

- 仅在交互界面的主代理中跟踪 `write`、`edit`、`apply_patch` 和 `ast_edit` 明确指定的工作目录内文件。不会主动追踪 Shell 命令、子代理或外部编辑器的修改。
- 跳过大于 1 MiB 的文件、二进制文件、符号链接、常见构建目录以及 `.env`、私钥等部分敏感文件。
- `~/.omp/turn-diff/` 中保存的是文件修改前后的完整内容，不只是差异。过滤规则不能排除所有敏感信息；需要清理时，在对应会话中运行 `/diff clear`。
