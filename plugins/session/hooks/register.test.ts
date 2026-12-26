import { expect, test } from 'claude-code/testing'

const SID = 'c65279cd-3a7c-40a7-85a3-ab24061676fc'
const PTR = `read /n.md — HANDOFF v1 mode=mid parent=${SID}`
const NOW_MS = 1_000_000 * 1000

// On Windows the engine hands the hooks C:\home\u\... for /home/u/..., so the fake disk is keyed without
// the drive and with forward slashes, and the same tests pass there.
const key = (path: string) => path.replace(/^[A-Za-z]:(?=[\\/])/, '').replaceAll('\\', '/')

function seed(on: any, opts: { flagAge?: number; draft?: string; store?: Record<string, unknown>; env?: Record<string, string>; flagHome?: string } = {}) {
  const env = opts.env ?? { HOME: '/home/u' }
  const files: Record<string, string> = {
    [`${opts.flagHome ?? '/home/u'}/.claude/handoff/${SID}.autoclear`]: JSON.stringify({ session_id: SID, pointer: PTR, created_at: 1_000_000 - (opts.flagAge ?? 10) }),
  }
  const ran: string[] = []
  const submitted: string[] = []
  const toasts: string[] = []
  const logs: string[] = []
  on('turn.complete', () => ({ text: '' }))
  on('session.id', () => ({ value: SID }))
  on('session.cwd', () => ({ value: '/proj' }))
  on('env.get', (_: any, e: any) => ({ value: env[e.name] }))
  on('clock.now', () => ({ value: NOW_MS }))
  on('fs.exists', (_: any, e: any) => ({ value: key(e.path) in files }))
  on('fs.read', (_: any, e: any) => ({ value: files[key(e.path)] }))
  on('fs.write', (_: any, e: any) => { files[key(e.path)] = e.text; return { value: undefined } })
  on('prompt.read', () => ({ value: { text: opts.draft ?? '', cursor: 0 } }))
  on('store.get', (_: any, e: any) => ({ value: opts.store?.[e.key] }))
  on('store.set', () => ({ value: undefined }))
  on('command.run', (_: any, e: any) => { ran.push(e.command); return { text: '' } })
  on('prompt.submit', (_: any, e: any) => { submitted.push(e.text); return { text: e.text } })
  on('ui.toast', (_: any, e: any) => { toasts.push(e.text); return { value: undefined } })
  on('ui.log', (_: any, e: any) => { logs.push(e.text); return { value: undefined } })
  return { files, ran, submitted, toasts, logs }
}

test('fresh flag clears once and submits the pointer once', async ($, on) => {
  const s = seed(on)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(s.ran).toEqual(['clear'])
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(s.submitted).toEqual([PTR])
})

test('no flag does nothing', async ($, on) => {
  const s = seed(on)
  s.files[`/home/u/.claude/handoff/${SID}.autoclear`] = ''
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(s.ran).toEqual([])
  expect(s.toasts).toEqual([])
})

test('draft skips, toasts the reason and consumes the flag', async ($, on) => {
  const s = seed(on, { draft: 'x' })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(s.ran).toEqual([])
  expect(s.toasts).toEqual(['auto-clear skipped: draft'])
  expect(s.files[`/home/u/.claude/handoff/${SID}.autoclear`]).toBe('')
})

const SKIPPED_MIN_GAP = 'auto-clear skipped: min-gap. To continue by hand, copy the pointer line above, run /clear and paste it.'

test('second clear inside the default 2-minute gap is refused, with a lasting line that says why', async ($, on) => {
  const s = seed(on, { store: { 'clears:/proj': [1_000_000 - 119] } })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(s.ran).toEqual([])
  expect(s.toasts).toEqual(['auto-clear skipped: min-gap'])
  expect(s.logs).toEqual([SKIPPED_MIN_GAP])
})

test('second clear 2 minutes after the first one runs by default', async ($, on) => {
  const s = seed(on, { store: { 'clears:/proj': [1_000_000 - 120] } })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(s.ran).toEqual(['clear'])
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(s.submitted).toEqual([PTR])
  expect(s.toasts).toEqual([])
  expect(s.logs).toEqual([])
})

// The homes are POSIX paths because off Windows the engine takes a drive path as relative.
test('Windows: only USERPROFILE is set, the flag is found and consumed', async ($, on) => {
  const home = '/profile/u'
  const s = seed(on, { env: { USERPROFILE: home }, flagHome: home })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(s.ran).toEqual(['clear'])
  expect(s.files[`${home}/.claude/handoff/${SID}.autoclear`]).toBe('')
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(s.submitted).toEqual([PTR])
})

test('Windows: HOME points elsewhere, the flag under USERPROFILE is still found', async ($, on) => {
  const home = '/profile/u'
  const s = seed(on, { env: { HOME: '/unix-home', USERPROFILE: home }, flagHome: home })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(s.ran).toEqual(['clear'])
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(s.submitted).toEqual([PTR])
})
