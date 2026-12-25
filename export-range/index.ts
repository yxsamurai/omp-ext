import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent'

const usage = '/export-range [--no-open] [文件.md]'

export default function (pi: ExtensionAPI) {
  pi.registerCommand('export-range', {
    description: `选择当前分支的起止消息，导出为 Markdown 并打开所在目录：${usage}`,
    async handler(args, ctx) {
      if (!ctx.hasUI) throw Error('/export-range 需要交互界面')
      const input = args.trim()
      const noOpen = /^--no-open(?:\s+|$)/.exec(input)
      const target = noOpen ? input.slice(noOpen[0].length) : input
      const path = target.replace(/^"(.*)"$/, '$1')
      if (target.startsWith('--') || (path && !/\.md$/i.test(path))) {
        ctx.ui.notify(`用法：${usage}`, 'warning')
        return
      }

      const messages: { role: string, text: string }[] = []
      const labels: string[] = []
      for (const entry of ctx.sessionManager.getBranch()) {
        if (entry.type !== 'message') continue
        const message = entry.message
        if (message.role !== 'user' && message.role !== 'assistant') continue
        const text = typeof message.content === 'string' ? message.content : message.content
          .flatMap(block => block.type === 'text' ? [block.text] : []).join('\n\n')
        if (!text.trim()) continue
        const role = message.role === 'user' ? '用户' : '助手'
        messages.push({ role, text })
        const preview = text.trimStart().slice(0, 100).replace(/\s+/g, ' ')
        labels.push(`#${messages.length} ${role} · ${preview}`)
      }
      if (!messages.length) {
        ctx.ui.notify('当前分支没有可导出的对话文本', 'info')
        return
      }

      const first = await ctx.ui.select('选择起始消息（含）', labels)
      if (!first) return
      const start = labels.indexOf(first)
      const last = await ctx.ui.select(`从 #${start + 1} 开始，选择结束消息（含）`, labels.slice(start))
      if (!last) return
      const end = labels.indexOf(last, start)
      const file = resolve(ctx.cwd, path || `omp-${Date.now()}-${start + 1}-${end + 1}.md`)
      const sections: string[] = []
      for (let i = start; i <= end; i++) {
        const { role, text } = messages[i]
        sections.push(`## ${role} #${i + 1}\n\n${text}`)
      }
      try {
        await writeFile(file, sections.join('\n\n') + '\n', { flag: 'wx', mode: 0o600 })
        ctx.ui.notify(`已导出 ${sections.length} 条消息到 ${file}`, 'info')
      } catch (error) {
        const reason = (error as NodeJS.ErrnoException).code === 'EEXIST' ? `文件已存在：${file}` : String(error)
        ctx.ui.notify(`导出失败：${reason}`, 'error')
        return
      }
      if (noOpen) return

      const opener = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
      const warn = (reason: string) => ctx.ui.notify(`已导出，但无法打开所在目录：${reason}`, 'warning')
      try {
        const child = spawn(opener, [dirname(file)], { stdio: 'ignore', detached: true })
        child.once('error', error => warn(error.message))
        // Windows Explorer can return 1 after successfully handing off to the desktop.
        if (process.platform !== 'win32') {
          child.once('exit', code => {
            if (code !== 0) warn(`${opener} 退出码 ${code}`)
          })
        }
        child.unref()
      } catch (error) {
        warn(String(error))
      }
    },
  })
}
