// 预览和实际发送共用同一份建单规则与状态说明
export type PromptStatus = '执行中' | '待执行'

export interface PromptInput {
  projectId: string
  workspaceId: string
  status: PromptStatus
  request: string
  images: string[]
}

export const FIXED_RULE = `按我的要求核对对象和数量，信息不足时只问缺口。
使用 Agy Tasks 任务看板的 create_task 逐项建单，按下方项目和默认状态执行，权限默认沿用看板默认设置（不额外传 access 降级），单项另有要求时以该项为准。
标题写对象和目标，描述用一句话写清交付物和必要约束。
建单时不查库、不搜代码、不预设结论，分析和方案留到任务执行时完成。`

/** 统一路径分隔符为正斜杠，便于展示和跨平台搜索 */
export function normalizeDisplayPath(raw?: string): string {
  return raw ? raw.replace(/\\/g, '/').replace(/\/+$/, '') : ''
}

/** 按实际工作区和建单状态生成首条消息，纯图片需求交给会话识别 */
export function buildPromptText(input: {
  projectName: string
  projectPath?: string
  status: PromptStatus
  request: string
  imageCount: number
}): string {
  const projectTarget = normalizeDisplayPath(input.projectPath) || input.projectName || '当前会话项目'
  const settings = [`项目：${projectTarget}`, `默认状态：${input.status}（${input.status === '执行中' ? '立即执行，run=true' : '仅保存，run=false'}）`]
  if (input.imageCount > 0) settings.push(`请先读取全部 ${input.imageCount} 张图片`)
  const request = input.request.trim() || (input.imageCount ? '请根据图片内容建单。' : '')
  return [FIXED_RULE, settings.join(' · '), '', `需求：${request}`].join('\n')
}
