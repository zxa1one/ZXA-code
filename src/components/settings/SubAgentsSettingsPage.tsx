import { useCallback, useEffect, useState } from 'react'
import { Activity, Bot, RefreshCw, XCircle } from 'lucide-react'
import type { SubAgentConfig, SubAgentTaskRecord } from '../../../electron/engine/contracts'
import { useI18n } from '../../i18n/useI18n'
import { engineErrorMessage, getEngine } from '../../services/zEngine'
import { Switch } from '../ui/Controls'
import { MotionButton } from '../ui/MotionButton'
import { SettingsCard, SettingsPageHeader, SettingsRow } from './SettingsUI'

const DEFAULT_CONFIG: SubAgentConfig = {
  enabled: false,
  maxConcurrency: 3,
  maxRequestsPerTask: 8,
  maxTokensPerTask: 32_000,
  maxDepth: 1,
}

export function SubAgentsSettingsPage() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const [config, setConfig] = useState<SubAgentConfig>(DEFAULT_CONFIG)
  const [tasks, setTasks] = useState<SubAgentTaskRecord[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!window.zEngine?.subagents) return
    try {
      const [cfg, list] = await Promise.all([
        getEngine().subagents!.getConfig(),
        getEngine().subagents!.listTasks(),
      ])
      setConfig(cfg)
      setTasks(list)
    } catch (error) {
      setNotice(engineErrorMessage(error))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const patchConfig = async (patch: Partial<SubAgentConfig>) => {
    if (busy || !window.zEngine?.subagents) return
    setBusy(true)
    setNotice(null)
    try {
      const next = await getEngine().subagents!.updateConfig(patch)
      setConfig(next)
    } catch (error) {
      setNotice(engineErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const cancelTask = async (taskId: string) => {
    if (!window.zEngine?.subagents) return
    await getEngine().subagents!.cancel(taskId)
    await refresh()
  }

  return (
    <div>
      <SettingsPageHeader
        title={zh ? '子智能体' : 'Sub-agents'}
        description={
          zh
            ? '默认关闭，由用户主动启用。子智能体拥有独立上下文和只读权限上限，受并发、请求数、Token 与递归深度严格约束。'
            : 'Disabled by default and opt-in. Sub-agents run with isolated context, tightened read-only permissions, and strict concurrency, request, token, and recursion limits.'
        }
      />

      <div className="space-y-4">
        <SettingsCard
          icon={Bot}
          title={zh ? '子智能体运行时策略' : 'Sub-agent Runtime Policy'}
          description={zh ? '权限只允许继承并进一步收紧，严禁无限递归派生。' : 'Permissions can only tighten from parent scope; infinite recursive spawning is blocked.'}
        >
          <div className="divide-y divide-line">
            <SettingsRow
              title={zh ? '启用子智能体系统' : 'Enable Sub-agent Runtime'}
              description={zh ? '关闭时不会创建任何并行子智能体任务。' : 'When off, no parallel sub-agent tasks can be spawned.'}
            >
              <Switch
                checked={config.enabled}
                disabled={busy}
                onChange={(enabled) => void patchConfig({ enabled })}
                label={zh ? '启用子智能体系统' : 'Enable Sub-agent Runtime'}
              />
            </SettingsRow>
            <SettingsRow
              title={zh ? '最大并发任务数' : 'Max Concurrent Tasks'}
              description={zh ? '同时运行的子智能体上限（1–8）' : 'Maximum concurrent sub-agent tasks (1–8)'}
            >
              <input
                type="number"
                min={1}
                max={8}
                value={config.maxConcurrency}
                disabled={busy}
                onChange={(event) => void patchConfig({ maxConcurrency: Number(event.target.value) })}
                className="h-8 w-20 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-primary"
              />
            </SettingsRow>
            <SettingsRow
              title={zh ? '单任务请求上限' : 'Max Requests per Task'}
              description={zh ? '每个子任务最多发起的模型请求次数（1–30）' : 'Maximum model requests per sub-agent task (1–30)'}
            >
              <input
                type="number"
                min={1}
                max={30}
                value={config.maxRequestsPerTask}
                disabled={busy}
                onChange={(event) => void patchConfig({ maxRequestsPerTask: Number(event.target.value) })}
                className="h-8 w-20 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-primary"
              />
            </SettingsRow>
            <SettingsRow
              title={zh ? '单任务 Token 预算' : 'Token Budget per Task'}
              description={zh ? '达到预算后自动汇总并终止子任务' : 'Automatically stops and summarizes once reached'}
            >
              <input
                type="number"
                min={2000}
                max={200000}
                step={2000}
                value={config.maxTokensPerTask}
                disabled={busy}
                onChange={(event) => void patchConfig({ maxTokensPerTask: Number(event.target.value) })}
                className="h-8 w-28 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-primary"
              />
            </SettingsRow>
            <SettingsRow
              title={zh ? '最大递归深度' : 'Max Recursion Depth'}
              description={zh ? '硬上限为 2，防止无限递归创建子智能体' : 'Hard capped at 2 to prevent infinite recursion'}
            >
              <input
                type="number"
                min={1}
                max={2}
                value={config.maxDepth}
                disabled={busy}
                onChange={(event) => void patchConfig({ maxDepth: Number(event.target.value) })}
                className="h-8 w-20 rounded-[var(--radius-control)] border border-line-strong bg-elevated px-2.5 text-[13px] text-primary"
              />
            </SettingsRow>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Activity}
          title={zh ? '任务状态追踪' : 'Task Monitor'}
          description={zh ? '查看近期子智能体任务状态、消耗与取消操作。' : 'Inspect recent sub-agent runs, usage, and cancel active tasks.'}
          action={
            <MotionButton
              type="button"
              onClick={() => void refresh()}
              className="flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-elevated px-2.5 text-[12.5px] text-secondary hover:bg-hover hover:text-primary"
            >
              <RefreshCw size={13} strokeWidth={1.8} />
              {zh ? '刷新' : 'Refresh'}
            </MotionButton>
          }
        >
          <div className="divide-y divide-line">
            {tasks.length === 0 ? (
              <div className="px-4 py-6 text-center text-[13px] text-muted-fg">
                {zh ? '暂无子智能体运行记录' : 'No sub-agent tasks recorded yet'}
              </div>
            ) : (
              tasks.map((task) => (
                <SettingsRow
                  key={task.id}
                  title={`${task.title} · [${task.status}]`}
                  description={`${task.modelId} · ${task.requestsUsed} reqs · ${task.tokensUsed} tokens${task.error ? ` · ${task.error}` : ''}`}
                >
                  {(task.status === 'running' || task.status === 'queued') && (
                    <MotionButton
                      type="button"
                      onClick={() => void cancelTask(task.id)}
                      className="flex h-8 items-center gap-1 rounded-[var(--radius-control)] border border-line px-2.5 text-[12.5px] text-red-400 hover:bg-hover"
                    >
                      <XCircle size={13} />
                      {zh ? '取消' : 'Cancel'}
                    </MotionButton>
                  )}
                </SettingsRow>
              ))
            )}
          </div>
        </SettingsCard>

        {notice && <p role="status" className="text-[13px] text-secondary">{notice}</p>}
      </div>
    </div>
  )
}
