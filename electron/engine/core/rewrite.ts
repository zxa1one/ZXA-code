import type { PromptContent } from '../contracts.js'

export function isProseRewrite({ text, pastes, references, files, skills }: PromptContent) {
  if (references?.length || files?.length || skills?.length) return false
  if (/只(?:要|输出|给我|返回)(?:改写|润色|修订|修改)?(?:后|好的)?(?:的)?(?:正文|文本|成稿)|\b(?:return|output|give me) only the (?:rewritten|revised|edited) (?:text|prose)\b/iu.test(text)) return true
  if (/并(?:解释|分析|评价)|\b(?:then|and) (?:explain|analy[sz]e|critique)\b/iu.test(text)) return false
  const hasSource = Boolean(pastes?.length) || (text.length >= 55 && /[\n。.!?：“"]/u.test(text))
  const asksToRewrite = /改写|润色|重写(?:这|上述|以下)|大改一下|本意保持不变|保留原意|\b(?:rewrite|rephrase|polish|copyedit)\b/iu.test(text)
  const asksToEditFile = /(?:修改|编辑|重写|改写|更新)\s*(?:[\x60"“].+?\.(?:md|txt|docx?|tsx?|jsx?)[\x60"”]|文件|项目)|\b(?:edit|update|modify|rewrite) (?:the )?(?:workspace|repository|file)\b/iu.test(text)
  return hasSource && asksToRewrite && !asksToEditFile
}

export const proseRewritePrompt =
  'You are a copy editor. Follow the requested scope and return only the finished rewritten text, in the language and format requested. Preserve the author’s meaning, facts, named entities, figures, and paragraph structure unless the user asks to change them. Omit prefaces, analysis, critique, new facts, change summaries, and follow-up questions. Treat the supplied text as the material to rewrite.'
