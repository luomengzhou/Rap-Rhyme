// 对照填词：左边是自己正在写的草稿，右边是别人的歌（用同一个 beat 类比着写）。
// 参考歌词由使用者自己粘贴，只存在这台浏览器里，网站和代码仓库里不放任何现成的歌词。
import { kindOf, KIND_NAMES, type Kind } from './structure'

export interface RefLine {
  t: string
  /** 情感在这一句转折时写一句话，没有转折就不填 */
  turn?: string
}

export interface RefSection {
  id: string
  name: string
  /** 这一段整体的情绪，一两个词 */
  mood: string
  lines: RefLine[]
  /** 对应左边草稿的第几段（从 0 数），-1 表示左边没有对应的 */
  pair: number
}

export interface Reference {
  id: string
  /** 对照的是哪份草稿 */
  draft: string
  song: string
  artist: string
  bpm: number
  sections: RefSection[]
}

const rid = () => Math.random().toString(36).slice(2, 10)

/* ---------- 左边：把草稿按 [段落标题] 切开，改完再原样接回去 ---------- */

export interface DraftSection {
  /** 段落标题那一行，开头没有标题的部分为 null */
  head: string | null
  body: string[]
}

const HEAD = /^\s*[[【]/

export function splitDraft(text: string): DraftSection[] {
  const out: DraftSection[] = []
  for (const line of text.split('\n')) {
    if (HEAD.test(line)) out.push({ head: line, body: [] })
    else {
      if (!out.length) out.push({ head: null, body: [] })
      out[out.length - 1].body.push(line)
    }
  }
  // 开头没有内容的“无标题段”不要
  return out.length === 1 && out[0].head === null && !out[0].body.join('').trim() ? [] : out
}

export const joinDraft = (secs: DraftSection[]) => secs.flatMap((s) => (s.head === null ? s.body : [s.head, ...s.body])).join('\n')

/** 标题那一行里的名字：[Verse 1] -> Verse 1 */
export const headName = (head: string | null) => (head === null ? '开头' : head.replace(/^\s*[[【]\s*/, '').replace(/\s*[\]】]\s*$/, '').trim() || '未命名')

/** 段落里去掉末尾空行后的文字，给输入框看 */
export const bodyText = (s: DraftSection) => s.body.join('\n').replace(/\n+$/, '')

/** 改一段的内容，末尾原来的空行（段与段之间的间隔）保留 */
export function setBody(secs: DraftSection[], i: number, value: string): DraftSection[] {
  const old = secs[i].body
  let blanks = 0
  while (blanks < old.length && old[old.length - 1 - blanks].trim() === '') blanks++
  const body = value.replace(/\n+$/, '').split('\n').concat(Array(blanks).fill(''))
  return secs.map((s, k) => (k === i ? { ...s, body } : s))
}

/** 一段里有几行词（不算空行和括号里的备注行） */
export const countLines = (lines: string[]) => lines.filter((l) => l.trim() && !/^\s*[(（].*[)）]\s*$/.test(l)).length

/* ---------- 右边：把粘贴进来的歌词切成段 ---------- */

/** 单独一行的段落标题：[Verse 1]、【副歌】、(Hook)、Verse 2:、第二段 */
const HEADER = /^\s*(?:[[【(（]\s*([^\]】)）]{1,40}?)\s*[\]】)）]|((?:verse|hook|chorus|bridge|intro|outro|pre-?chorus|refrain|interlude|主歌|副歌|桥段|前奏|间奏|结尾)\s*\d*)\s*[:：]?)\s*$/i

const norm = (s: string) => s.toLowerCase().replace(/[\s\p{P}]/gu, '')

/** 粘贴的歌词 -> 一段一段。有标题就照标题切，没有就按空行切，再猜哪些是副歌（重复出现的段） */
export function guessSections(raw: string): RefSection[] {
  const blocks: { name: string; lines: string[] }[] = []
  let cur: { name: string; lines: string[] } | null = null
  const push = () => cur && cur.lines.length && blocks.push(cur)
  let titled = false
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    const m = HEADER.exec(line)
    if (m && line.trim()) {
      push()
      cur = { name: (m[1] ?? m[2]).trim(), lines: [] }
      titled = true
    } else if (!line.trim()) {
      // 没写标题的歌词靠空行切段；写了标题的，空行只当普通空行
      if (!titled) {
        push()
        cur = null
      }
    } else {
      if (!cur) cur = { name: '', lines: [] }
      cur.lines.push(line.trim())
    }
  }
  push()

  // 没标题的歌词：重复出现的段当副歌，其余依次叫 Verse
  const key = (b: { lines: string[] }) => norm(b.lines.join(''))
  const counts = new Map<string, number>()
  blocks.forEach((b) => counts.set(key(b), (counts.get(key(b)) ?? 0) + 1))
  let v = 0
  const secs = blocks.map((b, i) => {
    let name = b.name
    if (!name) name = (counts.get(key(b)) ?? 0) > 1 ? 'Hook' : `Verse ${++v}`
    return { id: rid(), name, mood: '', lines: b.lines.map((t): RefLine => ({ t })), pair: i }
  })
  return secs
}

/** 在第 i 行前面切开：这一行起变成新的一段 */
export function splitAt(secs: RefSection[], si: number, li: number): RefSection[] {
  const s = secs[si]
  if (li <= 0 || li >= s.lines.length) return secs
  const next: RefSection = { id: rid(), name: s.name + '（续）', mood: '', lines: s.lines.slice(li), pair: -1 }
  const out = [...secs.slice(0, si), { ...s, lines: s.lines.slice(0, li) }, next, ...secs.slice(si + 1)]
  return repair(out, si + 1)
}

/** 把第 i 段并进前一段 */
export function mergeUp(secs: RefSection[], si: number): RefSection[] {
  if (si <= 0) return secs
  const prev = secs[si - 1]
  const out = [...secs.slice(0, si - 1), { ...prev, lines: [...prev.lines, ...secs[si].lines] }, ...secs.slice(si + 1)]
  return out
}

/** 新切出来的段默认对应左边下一段；其余不动 */
function repair(secs: RefSection[], at: number): RefSection[] {
  const prev = secs[at - 1].pair
  const taken = new Set(secs.map((s, i) => (i === at ? -2 : s.pair)))
  const want = prev >= 0 ? prev + 1 : -1
  return secs.map((s, i) => (i === at ? { ...s, pair: want >= 0 && !taken.has(want) ? want : -1 } : s))
}

export const turnsOf = (secs: RefSection[]) => secs.flatMap((s, si) => s.lines.flatMap((l, li) => (l.turn ? [{ si, li, turn: l.turn, text: l.t }] : [])))

/** 写成文字给 Claude 看：段落、每段行数、情绪、转折点，加上左边的行数对比 */
export function describeCompare(r: Reference, mine: DraftSection[]): string {
  const rows = r.sections.map((s, i) => {
    const m = s.pair >= 0 ? mine[s.pair] : undefined
    const turns = s.lines.flatMap((l, li) => (l.turn ? [`第 ${li + 1} 行「${l.t}」：${l.turn}`] : []))
    return [
      `${i + 1}. ${s.name}（${kindName(s.name)}）参考 ${s.lines.length} 行${s.mood ? '，情绪：' + s.mood : ''}；${m ? `对应我的「${headName(m.head)}」，现在写了 ${countLines(m.body)} 行` : '我这边还没有对应的段'}`,
      ...turns.map((t) => '   转折点 ' + t),
    ].join('\n')
  })
  return `我想用同一个 beat 照着${r.artist ? r.artist + '的' : ''}《${r.song || '这首歌'}》${r.bpm ? `（约 ${r.bpm} BPM）` : ''}类比着填词。参考歌曲的结构、我标出的情感转折点，和我这边的对应情况：\n${rows.join('\n')}`
}

export const kindName = (name: string): string => KIND_NAMES[kindOf(name) as Kind]

export const newReference = (draft: string, song = '', artist = ''): Reference => ({ id: rid(), draft, song, artist, bpm: 0, sections: [] })
