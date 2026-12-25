# omp-ext

[Oh My Pi](https://github.com/can1357/oh-my-pi) 扩展集：

- **turn-diff**：每轮对话结束后显示文件变更及增删行数。比较工具调用前后的快照，不依赖 Git。
- **smart-commit**：按当前会话的变更归属提交代码，默认生成英文 Conventional Commits 提交信息，可预览、修订或推送。
- **export-range**：交互选择当前分支的起止消息，将对话文本导出为 Markdown。

## 一键安装

先安装 Oh My Pi 和 [Bun](https://bun.sh/)。在仓库根目录运行：

```sh
bun run install.ts
```

脚本按锁文件安装依赖，将 `turn-diff.js`、`smart-commit.js` 和 `export-range.js` 打包到 `~/.omp/agent/extensions/`。如设置了 `PI_CODING_AGENT_DIR` 或 `PI_CONFIG_DIR`，脚本按该顺序优先使用对应目录。安装后重启 omp，输入 `/diff`、`/gcommit --help` 或 `/export-range`。

更新时拉取最新代码并重新运行安装命令。卸载时删除对应的 `.js` 文件，再重启 omp。卸载不删除历史快照或配置。

## 导出部分对话

运行 `/export-range`，按编号、角色和文本预览依次选择起始和结束消息。两端都包含，选同一条可单独导出；任一步按 Esc 取消。默认在工作目录生成 `omp-时间戳-起始编号-结束编号.md`，也可用 `/export-range "讨论记录.md"` 指定路径。目标目录须已存在，不覆盖已有文件。

导出成功后默认用系统文件管理器打开文件所在目录。仅保存文件时用 `/export-range --no-open`，也可指定路径：`/export-range --no-open "讨论记录.md"`。

仅对当前分支的用户和助手非空文本编号并导出，保留原文，不包含图片、思考块、工具调用和工具结果。文本不会自动脱敏，分享前请检查。

## 智能提交

| 命令 | 用途 |
| --- | --- |
| `/gcommit` | 默认由 `smol` 生成英文提交信息，仅提交到本地 |
| `/gcommit --model slow --push` | 本次用 `slow` 生成提交信息，提交后确认推送 |
| `/gcommit --preview` | 先查看差异和完整提交信息，确认后才提交 |
| `/gcommit -m "fix: handle empty files"` | 使用指定信息，不翻译、不改写 |
| `/gcommit --push` | 提交成功后确认并推送到当前分支的上游 |
| `/gcommit -m "修复空文件处理" --preview --push` | 自定义提交信息，分别确认提交和推送 |
| `/gcommit --amend -m "fix: preserve empty files"` | 修订最近一次提交，可只修改提交信息 |
| `/gcommit --no-push` | 本次禁用配置中的自动推送 |

`/gcommit` 会启动一次 Agent 对话，不直接执行 Git。需要支持 `eval` 的 `commit` 接口和 `ask` 工具的 omp。扩展解析参数并将操作要求交给 Agent；变更归属、预览确认和推送由 Agent 执行，不是 Git 钩子强制限制。提交范围为本会话主代理及其子代理的变更，不是整个暂存区。提交信息会出现在会话中。

推送需要已配置上游分支，可能同时发布此前未推送的提交。取消或推送失败时保留本地提交。`--amend` 会改写提交，已推送的提交修订后可能无法快进推送；命令不要求强推。

### 可选配置

在 `~/.omp/agent/smart-commit.json`（与 `extensions/` 同级）写入需要覆盖的字段。每次调用都会重新读取。默认值：

```json
{
  "model": "smol",
  "language": "English",
  "conventionalCommits": true,
  "autoPush": false,
  "confirmBeforePush": true,
  "messagePrompt": ""
}
```

模型优先级：`--model` > 配置文件的 `model` > `smol`。支持 omp `eval` 的 `completion` 模型选择器：`smol`、`slow`、`default`、已标记的模型（如 `m1`）和已配置的角色（如 `@writer`）。不直接接受 `provider/model`。只有提交信息生成使用该模型，主 Agent 仍负责选择变更、确认、提交和推送，不切换会话模型。生成失败时停止提交。

`messagePrompt` 用于补充写作要求，例如 `"Keep the subject under 72 characters"`。指定 `-m` 时跳过模型生成，原样使用提交信息。`autoPush` 控制默认是否推送，`confirmBeforePush` 控制推送前是否另行确认。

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
