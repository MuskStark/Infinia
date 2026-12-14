import { useState } from 'react'
import { MessagesSquare, Settings } from 'lucide-react'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  EffectBadge,
  IconCircle,
  Input,
  StatusDot,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
} from '../index.js'

/** 主题样例页：上游组件 × Infinia token（亮/暗切换验证色板）。 */
export function Demo() {
  const [dark, setDark] = useState(false)
  const [name, setName] = useState('')

  const toggleTheme = () => {
    const next = !dark
    setDark(next)
    // tokens.css 的暗色组挂在 [data-theme="dark"]，上游组件的暗色挂 .dark，
    // 两个开关一起切。
    document.documentElement.classList.toggle('dark', next)
    document.documentElement.dataset.theme = next ? 'dark' : 'light'
  }

  return (
    <>
      <main data-demo="ready" className="mx-auto flex max-w-2xl flex-col gap-6 p-8">
        <header className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">Infinia UI 样例页</h1>
          <Button variant="outline" size="sm" onClick={toggleTheme}>
            {dark ? '切到亮色' : '切到暗色'}
          </Button>
        </header>

        <section className="flex items-center gap-3">
          <Button className="bg-primary text-primary-foreground hover:bg-primary/90 dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary/90">
            发送
          </Button>
          <Button variant="secondary">取消</Button>
          <Button variant="destructive">删除会话</Button>
          <Badge className="border-0 bg-accent-soft text-primary">蜂蜜色主色</Badge>
        </section>

        <section className="flex items-center gap-3">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="会话名称"
          />
          <Switch aria-label="自动折叠上下文" />
        </section>

        <Tabs defaultValue="chat">
          <TabsList>
            <TabsTrigger value="chat">会话</TabsTrigger>
            <TabsTrigger value="workflow">工作流</TabsTrigger>
          </TabsList>
          <TabsContent value="chat">会话列表占位内容。</TabsContent>
          <TabsContent value="workflow">工作流列表占位内容。</TabsContent>
        </Tabs>

        <section data-demo="primitives" className="flex items-center gap-3">
          <IconCircle icon={<MessagesSquare />} label="会话" current />
          <IconCircle icon={<Settings />} label="设置" />
          <span className="flex items-center gap-2">
            <StatusDot tone="running" label="运行中" />
            <StatusDot tone="awaiting-approval" label="待批准" />
            <StatusDot tone="ok" label="正常" />
            <StatusDot tone="neutral" label="未知" />
          </span>
          <EffectBadge effect="read">读取</EffectBadge>
          <EffectBadge effect="write">写入</EffectBadge>
          <EffectBadge effect="execute">执行</EffectBadge>
          <EffectBadge effect="network">联网</EffectBadge>
        </section>

        <section className="flex items-center gap-3">
          <Tooltip content="键盘快捷键：⌘K">
            <Button variant="ghost" size="sm">帮助</Button>
          </Tooltip>

          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">打开对话框</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>清空会话</DialogTitle>
                <DialogDescription>消息与操作流水将从会话中移除，此操作不可撤销。</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="ghost">再想想</Button>
                <Button variant="destructive">清空</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </section>
      </main>
    </>
  )
}
