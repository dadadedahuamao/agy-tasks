// 判断回复的含义：是否报告完成、是否在等用户答复
export const asksQuestion = (msg: string) => {
  // 提问之后常跟一句补充说明，所以看整个末段；代码和链接里的问号不算
  const last = msg.replace(/```[\s\S]*?(```|$)/g, '').trim().split(/\n\s*\n/).at(-1)!
  const s = last.replace(/`[^`]*`|\]\([^)]*\)|https?:\S+/g, '')
  return /[?？]/.test(s) || WAITING.test(s)
}
/** 没有问号，但说明了要等用户表态才继续，例如「请确认效果，拍板后我开始开发」 */
const WAITING =
  /(请|等待?|麻烦|需要)(你|您|先)?[^。！!；;\n]{0,24}(确认|拍板|批准|答复|回复)|(确认|拍板|同意|批准|答复|回复)(无误|通过|我)?[^。！!；;，,\n]{0,6}(后|即可)[，,\s]*(我|再|就|会|将|立刻|立即|马上|即可|开始|继续)|please (confirm|approve)|let me know|once you (confirm|approve)|waiting for your/i

/** 写在任务说明里，让 agy 在真正做完时单独写出这一行。会话停下不等于做完 */
export const DONE_MARK = '任务已完成'
const isMark = (s: string) => s.replace(/[\s*_`#>「」【】[\]。.!！✅]/g, '') === DONE_MARK
/** 标记要出现在回复末尾，中间提到不算 */
export function splitMark(s: string) {
  const lines = s.trimEnd().split('\n')
  const at = lines.findLastIndex(isMark)
  if (at < 0 || lines.slice(at + 1).filter((x) => x.trim()).length > 2) return { text: s, done: false }
  return { text: lines.filter((_, i) => i !== at).join('\n').trim(), done: true }
}
