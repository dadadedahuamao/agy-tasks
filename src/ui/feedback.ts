export const repository = 'https://github.com/dadadedahuamao/agy-tasks'
export const newIssue = repository + '/issues/new'
export const categories = [
  { name: '报告问题', icon: 'circle-alert', title: '问题标题', hint: '请描述遇到的问题、操作步骤和预期结果。' },
  { name: '功能建议', icon: 'sparkles', title: '建议标题', hint: '你想在哪个场景下使用它？希望如何操作？' },
  { name: '使用咨询', icon: 'message-square', title: '咨询标题', hint: '你想完成什么？在哪一步遇到了困难？' }
] as const

export function issueDraft(category: typeof categories[number], subject: string, detail: string, version?: string) {
  const title = '[' + category.name + '] ' + subject.trim()
  const body = detail.trim() + (version ? '\n\n---\n任务看板 v' + version : '')
  const url = newIssue + '?' + new URLSearchParams({ title, body })
  // 预填链接过长时保留完整文本，让用户手动粘贴。
  return { title, body, markdown: '# ' + title + '\n\n' + body, url: url.length <= 7500 ? url : null }
}
