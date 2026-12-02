// 空中しっぽ取りの検証。node verify.mjs（テスト中は無音: mute.mjs）
import './mute-auto.mjs'  // テスト中は絶対に音を出さない（playwright を無音に差し替え）
import { chromium, webkit } from 'playwright'
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { MUTE_LAUNCH, muteContext } from './mute.mjs'
import { createWorld } from './shared/track.js'
import { setupArena } from './shared/arena.js'
import { createRunner, stepRunner, rayHit, findAnchor, RUN } from './shared/runner.js'
import { createMatch, stepMatch, TAG } from './shared/tag.js'
import { createTraffic, CARS } from './shared/traffic.js'
import { AREA } from './shared/arena.js'
const ROOT = import.meta.dirname
mkdirSync(ROOT + '/shots', { recursive: true })
const PORT = Number(process.env.VPORT || 5392)
const server = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } })
await new Promise(r => setTimeout(r, 400))
const URL0 = `http://localhost:${PORT}/`
let pass = 0, fail = 0
const results = []
async function t(name, fn) {
  try { const r = await fn(); if (r === false) throw new Error('false'); pass++; results.push(`ok   ${name}${r && r !== true ? '  ' + JSON.stringify(r) : ''}`) }
  catch (e) { fail++; results.push(`FAIL ${name}  ${e.message.split('\n')[0]}`) }
}
const expect = (c, msg) => { if (!c) throw new Error(msg) }
const GL = ['--use-angle=metal', '--enable-unsafe-swiftshader']
async function open(browser, opts = {}, q = '') {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 390, height: 844 }, ...opts })
  await muteContext(ctx)
  await ctx.addInitScript(() => { try { localStorage.clear() } catch (e) {} })
  const p = await ctx.newPage(); p.errs = []
  p.on('pageerror', e => p.errs.push('pageerror ' + e.message))
  p.on('console', m => { if (m.type() === 'error' && !/GL Driver|WebGL|GPU stall/.test(m.text())) p.errs.push('console ' + m.text()) })
  p.on('requestfailed', r => { if (!/fonts\.(googleapis|gstatic)/.test(r.url())) p.errs.push('reqfail ' + r.url()) })
  await p.goto(URL0 + q); await p.waitForFunction(() => window.__ttReady, null, { timeout: 20000 })
  return p
}
const overflow = p => p.evaluate(() => {
  const W = document.documentElement.clientWidth, bad = []
  for (const el of document.querySelectorAll('.screen:not(.hidden) *, #hud:not(.hidden) *')) {
    if (el.closest('.hidden') || (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true }))) continue
    if (el.closest('#arrow,#miss,#say')) continue
    const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) bad.push((el.id || el.className || el.tagName) + ':' + Math.round(r.left) + '-' + Math.round(r.right))
  }
  return { sw: document.documentElement.scrollWidth, W, bad: bad.slice(0, 5) }
})
const fit = q => q.evaluate(() => {
  const H = innerHeight, de = document.documentElement, over = []
  if (de.scrollHeight > H + 1) over.push('page:' + de.scrollHeight)
  for (const el of document.querySelectorAll('.screen:not(.hidden) button,.screen:not(.hidden) a,.screen:not(.hidden) canvas,.screen:not(.hidden) h1,#hud:not(.hidden) button,#hud:not(.hidden) .rope-bar')) {
    if (el.closest('.hidden')) continue
    const r = el.getBoundingClientRect(); if (!r.width) continue
    if (r.bottom > H + 1 || r.top < -1) over.push((el.id || el.className) + ':' + Math.round(r.top) + '-' + Math.round(r.bottom))
  }
  // 物干し・時計・休憩・スティック・跳ぶ・タイトルの部品が重ならない
  const rs = [...document.querySelectorAll('#hud:not(.hidden) .line,#hud:not(.hidden) .clock,#hud:not(.hidden) #btnPause,#touch:not(.hidden) .tbtn,#touch:not(.hidden) .stick,.screen:not(.hidden) .go,.screen:not(.hidden) .text-btn,.screen:not(.hidden) .logo,.screen:not(.hidden) .level')].map(e => [e.id || e.className, e.getBoundingClientRect()])
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i][1], b = rs[j][1]; if (a.width && b.width && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) over.push('overlap ' + rs[i][0] + '×' + rs[j][0]) }
  const lg = document.querySelector('.screen:not(.hidden) .logo span'); if (lg && lg.getClientRects().length > 1) over.push('logo wraps')
  return { H, over: over.slice(0, 6) }
})

// ---------------------------------------------------------------- 仕組み（node だけ）
const world = setupArena(createWorld('city'))
const B = world.bounds, CX = (B.x0 + B.x1) / 2
const step = (r, inp, n = 1) => { for (let i = 0; i < n; i++) { r.events.length = 0; stepRunner(r, inp, 1 / 60, world) } }
await t('ワイヤー: 届く距離は70m。遠い所を押すと、その向きの届く所に掛かり、届く距離より長くはならない', () => {
  const r = createRunner({ id: 'a', spawn: { x: 0, y: 0, z: 690, yaw: 0 } })
  step(r, { wire: true, wireAt: { x: 18, y: 40, z: 790 } })
  expect(r.rope && Math.hypot(r.rope.x - r.x, r.rope.y - r.y, r.rope.z - r.z) <= RUN.wireRange + 3, JSON.stringify(r.events))
  const miss = { d: Math.hypot(18, 40, 100) }
  const r2 = createRunner({ id: 'b', spawn: { x: 0, y: 0, z: 690, yaw: 0 } })
  step(r2, { wire: true, wireAt: { x: 18, y: 30, z: 740 } })
  expect(r2.rope, 'near not attached'); return { far: Math.round(miss.d), nearLen: +r2.rope.len.toFixed(1), range: RUN.wireRange }
})
await t('巻取ボタンは無い（boost を押しても何も変わらない）', () => {
  const mk = () => { const r = createRunner({ id: 'a', spawn: { x: 0, y: 12, z: 700, yaw: 0 } }); r.grounded = false; r.vz = 12; r.rope = { x: 0, y: 30, z: 712, len: 21, t: 0 }; return r }
  const a = mk(), b = mk()
  step(a, { boost: true }, 40); step(b, {}, 40)
  expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) < 1e-9, 'differs'); return true
})
await t('掛けた瞬間に位置が飛ばない（瞬間移動しない）・地面から掛けても振り子で浮く', () => {
  const r = createRunner({ id: 'a', spawn: { x: 0, y: 0, z: 690, yaw: 0 } })
  const a = findAnchor(world, r); expect(a, 'no anchor')
  const x0 = r.x, z0 = r.z
  step(r, { wire: true, wireAt: { x: a.x, y: a.y, z: a.z } })
  const jump1 = Math.hypot(r.x - x0, r.z - z0)
  let maxY = 0, landed = false, maxStep = 0, px = r.x, py = r.y, pz = r.z
  for (let i = 0; i < 90; i++) { step(r, { throttle: 1 }); if (r.events.some(e => e.t === 'land')) landed = true; maxY = Math.max(maxY, r.y); maxStep = Math.max(maxStep, Math.hypot(r.x - px, r.y - py, r.z - pz)); px = r.x; py = r.y; pz = r.z }
  expect(jump1 < 0.5 && maxStep < 0.7 && !landed && maxY > 3, JSON.stringify({ jump1, maxStep, landed, maxY })); return { firstStep: +jump1.toFixed(2), maxStepPerFrame: +maxStep.toFixed(2), maxY: +maxY.toFixed(1) }
})
await t('自動の巻き取り: 振り子のまま少しずつ縮む（重力は残る＝下へ落ちる時がある）', () => {
  const r = createRunner({ id: 'a', spawn: { x: 0, y: 14, z: 700, yaw: 0 } }); r.grounded = false; r.vz = 10; r.rope = { x: 0, y: 40, z: 712, len: 28, t: 0 }
  let minVy = 0; const L0 = r.rope.len
  for (let i = 0; i < 60 && r.rope; i++) { step(r, {}); minVy = Math.min(minVy, r.vy) }
  expect(r.rope && r.rope.len < L0 - 0.8 && r.rope.len > L0 - 8 && minVy < -1, JSON.stringify({ len: r.rope && r.rope.len, minVy })); return { L0, L1: +r.rope.len.toFixed(1), minVy: +minVy.toFixed(1) }
})
await t('飛ぶ方が走るより速い', () => {
  const r = createRunner({ id: 'a', spawn: { x: 0, y: 0, z: 600, yaw: 0 } })
  let run = 0; for (let i = 0; i < 120; i++) { step(r, { throttle: 1 }); run = Math.max(run, Math.hypot(r.vx, r.vz)) }
  const s = createRunner({ id: 'b', spawn: { x: 0, y: 0, z: 600, yaw: 0 } })
  let fly = 0, w = false
  for (let i = 0; i < 600; i++) { const inp = { throttle: 1, wire: false }; if (!s.rope && (s.grounded || s.vy < -2) && !w) { inp.wire = true; w = true } else w = false; step(s, inp); if (!s.grounded) fly = Math.max(fly, Math.hypot(s.vx, s.vz)) }
  expect(fly > run * 1.6, JSON.stringify({ run, fly })); return { run: +run.toFixed(1), fly: +fly.toFixed(1) }
})
await t('壁に張り付いたら上下左右に這える・何も押さなければ止まる・ワイヤーボタンで離れる（跳ぶボタンは無い）', () => {
  const o = world.colliders.find(c => c.kind === 'building' && c.cx > B.x0 + 20 && c.cx < B.x1 - 20 && c.cz > B.z0 + 20 && c.cz < B.z1 - 20 && c.y1 > 40 && c.hw > 8)
  const r = createRunner({ id: 'a', spawn: { x: o.cx, y: 0, z: o.cz - o.hl - 1.5, yaw: 0 } })
  step(r, { throttle: 1 }, 30)
  expect(r.climbing, 'not climbing')
  const y0 = r.y; step(r, { climbY: 1, climbX: 0 }, 60); const up = r.y - y0
  const x0 = r.x; step(r, { climbY: 0, climbX: 1 }, 60); const side = r.x - x0
  const y1 = r.y; step(r, { climbY: 0, climbX: 0 }, 60); const still = Math.abs(r.y - y1)
  const y2 = r.y; step(r, { climbY: -1, climbX: 0 }, 30); const down = y2 - r.y
  const x1 = r.x; step(r, { climbY: 0, climbX: -1 }, 30); const left = Math.abs(x1 - r.x)
  expect(up > 4 && Math.abs(side) > 3 && still < 0.05 && down > 2 && left > 1.5 && r.climbing, JSON.stringify({ up, side, still, down, left, cl: !!r.climbing }))
  step(r, { wire: true }); step(r, {}); expect(!r.climbing && !r.rope && !r.grounded, JSON.stringify({ cl: !!r.climbing, rope: !!r.rope }))
  return { up: +up.toFixed(1), side: +side.toFixed(1), down: +down.toFixed(1) }
})
await t('ワイヤーボタン: 地面から押すと前の上へ掛かり、もう一回で離して飛ぶ（相手は追わない）', () => {
  const r = createRunner({ id: 'a', spawn: { x: CX - 60, y: 0, z: (B.z0 + B.z1) / 2, yaw: 0 } })
  step(r, {}, 20); step(r, { wire: true })
  const hooked = !!r.rope, up = r.rope ? r.rope.y - r.y : 0
  step(r, { throttle: 1 }, 40); const still = !!r.rope
  step(r, { wire: true }); step(r, {})
  expect(hooked && up > 3 && still && !r.rope && !r.grounded, JSON.stringify({ hooked, up, still, rope: !!r.rope })); return { up: +up.toFixed(1) }
})
await t('遠すぎる所を押すと、その向きで届く所に掛かる（空中出前と同じ）', () => {
  const r = createRunner({ id: 'a', spawn: { x: (B.x0 + B.x1) / 2, y: 0, z: (B.z0 + B.z1) / 2, yaw: 0 } })
  step(r, {}, 10)
  const w = { x: r.x + 60, y: 120, z: r.z + 160 }
  step(r, { wire: true, wireAt: w })
  const miss = r.events.find(e => e.t === 'wireMiss')
  if (!r.rope) { expect(miss, 'no rope and no miss'); return { rope: false, miss: true } }
  const d = Math.hypot(r.rope.x - r.x, r.rope.y - r.y, r.rope.z - r.z)
  let yo = Math.atan2(r.rope.x - r.x, r.rope.z - r.z) - Math.atan2(60, 160); while (yo > Math.PI) yo -= 2 * Math.PI; while (yo < -Math.PI) yo += 2 * Math.PI
  expect(d <= RUN.wireRange + 3 && Math.abs(yo) < 1.6, JSON.stringify({ d, yo })); return { d: Math.round(d) }
})
await t('電柱・街灯にもワイヤーが掛かる（狙いが少しずれても吸いつく）', () => {
  const p = world.poles[10]
  const ox = p.cx + 14, oy = 1.5, oz = p.cz + 6
  const dx = p.cx + 0.9 - ox, dy = p.y1 - 1 - oy, dz = p.cz - oz, L = Math.hypot(dx, dy, dz)
  const h = rayHit(world, ox, oy, oz, dx / L, dy / L, dz / L, 400)
  expect(h && h.pole && h.x === p.cx && h.z === p.cz, JSON.stringify(h))
  return { poles: world.poles.length, lampsSignals: world.extraAnchors.length - world.poles.length }
})
await t('しっぽ: 飛び込んだ方が取る・止まっている人は取れない・続けて取り返せない', () => {
  const rs = [0, 1, 2, 3].map(i => createRunner({ id: 'p' + i, spawn: { x: CX + i * 60, y: 0, z: 700 } }))
  const m = createMatch(world, rs, 1); m.t = 10
  for (const r of rs) { r.y = 8; r.grounded = false }
  rs[1].x = CX; rs[1].z = 702; rs[1].vz = -12
  stepMatch(m, 1 / 60)
  const ev = m.events.find(e => e.t === 'steal'); m.events.length = 0
  expect(ev && ev.by === 1 && ev.from === 0 && m.players[0].tails === 0 && m.players[1].tails === 2, JSON.stringify(ev))
  rs[2].x = CX + 100; rs[3].x = CX + 101; rs[2].z = rs[3].z = 700; rs[2].vx = rs[3].vx = rs[2].vz = rs[3].vz = 0; rs[2].vy = rs[3].vy = 0
  stepMatch(m, 1 / 60)
  const ev2 = m.events.find(e => e.t === 'steal' && e.by >= 2); m.events.length = 0
  rs[0].vz = 12; rs[1].vz = 0; rs[1].x = CX; rs[1].z = 701.5; stepMatch(m, 1 / 60)
  const ev3 = m.events.find(e => e.t === 'steal')
  expect(!ev2 && !ev3, JSON.stringify({ ev2, ev3 })); return { immune: TAG.immune, sameCd: TAG.sameCd }
})
await t('通りの地面に居続けると光る（屋上は光らない・始まって5秒は光らない）', () => {
  const rs = [0, 1, 2, 3].map(i => createRunner({ id: 'p' + i, spawn: { x: CX + i * 60, y: 0, z: 700 } }))
  const m = createMatch(world, rs, 1)
  for (let i = 0; i < 60 * 4; i++) stepMatch(m, 1 / 60)
  const early = m.players[0].glow
  for (let i = 0; i < 60 * 3; i++) stepMatch(m, 1 / 60)
  const late = m.players[0].glow
  rs[1].onRoof = true; rs[1].y = 40; m.players[1].groundT = 0
  for (let i = 0; i < 60 * 3; i++) stepMatch(m, 1 / 60)
  expect(!early && late && !m.players[1].glow, JSON.stringify({ early, late, roof: m.players[1].glow })); return true
})
await t('電柱の手ぬぐいは地面から跳んでも届かない', () => {
  const r = createRunner({ id: 'a', spawn: { x: 0, y: 0, z: 600 } })
  step(r, { jump: true }); let top = 0; for (let i = 0; i < 90; i++) { step(r, {}); top = Math.max(top, r.y) }
  const chest = top + 1.1, need = world.tailSpots[0].y - TAG.freeR
  expect(chest < need, JSON.stringify({ chest, need })); return { reach: +chest.toFixed(1), need: +need.toFixed(1) }
})
await t('bot: 上手い人が一番強く、地面だけ・何もしないは勝てない。下手な人もほぼ毎回1本は取る（12試合で0本は2回まで。2026-11-03 範囲を広げた後）', () => {
  const out = execFileSync(process.execPath, ['tools/sim.mjs', '12'], { cwd: ROOT, encoding: 'utf8', timeout: 600000 })
  const get = k => { const l = out.split('\n').find(s => s.startsWith(k)); return { rank: +l.match(/順位 ([\d.]+)/)[1], wins: +l.match(/1位 (\d+)/)[1], none: +l.match(/1本も取れず (\d+)/)[1], tails: +l.match(/本数 ([\d.]+)/)[1] } }
  const r = { skilled: get('skilled'), sloppy: get('sloppy'), ground: get('ground'), idle: get('idle') }
  expect(r.skilled.rank < r.sloppy.rank && r.sloppy.rank < r.ground.rank && r.ground.wins === 0 && r.idle.wins === 0 && r.sloppy.none <= 2 && r.skilled.rank <= 2.3, JSON.stringify(r))
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, `順位${v.rank} 1位${v.wins} 本数${v.tails}`]))
})
await t('かんたん（既定）: 不慣れな人（反応0.6秒遅れ・狙いがぶれる・ボタンだけ）でも平均2位以内・毎回1本は取る。地面だけは勝てない', () => {
  const run = k => execFileSync(process.execPath, ['tools/sim.mjs', '12', k], { cwd: ROOT, encoding: 'utf8', timeout: 600000, env: { ...process.env, LEVEL: 'easy' } })
  const get = (out, k) => { const l = out.split('\n').find(s => s.startsWith(k)); return { rank: +l.match(/順位 ([\d.]+)/)[1], wins: +l.match(/1位 (\d+)/)[1], none: +l.match(/1本も取れず (\d+)/)[1] } }
  const b = get(run('beginner'), 'beginner'), g = get(run('ground'), 'ground')
  expect(b.rank <= 2.0 && b.none === 0 && g.rank >= 3, JSON.stringify({ b, g }))
  return { beginner: `順位${b.rank} 1位${b.wins}`, ground: `順位${g.rank}` }
})
await t('逃げるだけ: 自分だけ4本・CPU は0本・取られても CPU は持たない・0本で終わる', () => {
  const B2 = world.bounds, cx = (B2.x0 + B2.x1) / 2, cz = (B2.z0 + B2.z1) / 2
  const rs = [[cx, cz], [cx + 1.5, cz], [cx + 60, cz], [cx - 60, cz]].map(([x, z], i) => createRunner({ id: 'p' + i, spawn: { x, y: 0, z } }))
  const m = createMatch(world, rs, 1, 'normal', 'flee')
  const start = m.players.map(p => p.tails).join()
  m.t = 10; stepMatch(m, 1 / 60)
  const after = m.players.map(p => p.tails).join()
  for (let k = 0; k < 4; k++) { m.players[0].immune = 0; m.players[1].cd = {}; Object.assign(m.players[1].r, { x: cx + 1.5, z: cz, y: 0 }); stepMatch(m, 1 / 60) }
  expect(start === '4,0,0,0' && after === '3,0,0,0' && m.over && m.players[0].tails === 0, JSON.stringify({ start, after, over: m.over, left: m.players[0].tails })); return { start, after }
})
await t('逃げるだけ（8回ずつ・ふつう）: 逃げる bot は何もしない・地面だけより長く持つ。何もしないは1分以内に全部取られる', () => {
  const out = execFileSync(process.execPath, ['tools/flee.mjs', '6'], { cwd: ROOT, encoding: 'utf8', timeout: 600000 })
  const get = (lv, k) => { const l = out.split('\n').find(x => x.startsWith(lv.padEnd(6) + ' ' + k.padEnd(10))); const t = l.match(/時間 ([\d,]+)/)[1].split(',').map(Number); return t.reduce((a, b) => a + b, 0) / t.length }
  const r = { flee: get('normal', 'flee'), sloppy: get('normal', 'fleeSloppy'), ground: get('normal', 'ground'), idle: get('normal', 'idle') }
  expect(r.flee > r.ground * 2 && r.sloppy > r.ground * 2 && r.idle < 60 && r.ground < 60, JSON.stringify(r)); return r
})
// ---------------------------------------------------------------- 車（2026-11-03 本人「車を結構走らせて。ぶつかったら2秒気絶」）
await t('車: 遊ぶ範囲の通りに150台以上・建物や電柱と重ならない・同じ車線で重ならない', () => {
  const T = createTraffic(world); T.update(37)
  const inside = T.cars.filter(c => c.x > AREA.x0 && c.x < AREA.x1 && c.z > AREA.z0 && c.z < AREA.z1).length
  let bad = 0
  for (const c of T.cars) { if (c.x < AREA.x0 || c.x > AREA.x1 || c.z < AREA.z0 || c.z > AREA.z1) continue; for (const o of world.nearby(c.x, c.z)) { if (o.slab || o.y1 == null || o.def) continue; if (Math.abs(c.x - o.cx) < o.hw + 0.9 && Math.abs(c.z - o.cz) < o.hl + 0.9) bad++ } }
  for (const q of world.poles) for (const c of T.cars) if (Math.hypot(c.x - q.cx, c.z - q.cz) < 1.5) bad++
  let close = 0; for (const ln of T.lines) { const cs = T.cars.filter(c => c.line === ln); for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) if (Math.hypot(cs[i].x - cs[j].x, cs[i].z - cs[j].z) < 6) close++ }
  expect(inside >= 150 && bad === 0 && close === 0, JSON.stringify({ inside, bad, close })); return { all: T.cars.length, inside }
})
const carCase = () => {
  const rs = [0, 1, 2, 3].map(i => createRunner({ id: 'p' + i, spawn: { x: CX + i * 40, y: 30, z: 700 } }))
  for (const r of rs) { r.grounded = false; r.onRoof = true }
  const m = createMatch(world, rs, 1); m.t = 10; m.traffic.update(m.t)
  const c = m.traffic.cars.find(c => c.line.dx === 0 && c.z > AREA.z0 + 40 && c.z < AREA.z1 - 40 && c.x > AREA.x0 + 20 && c.x < AREA.x1 - 20)
  return { m, rs, c }
}
await t('車: 地面で当たるとはね飛ばされて2秒気絶（その間は走れない・ワイヤーも掛からない）。2秒で戻る', () => {
  const { m, rs, c } = carCase(), r = rs[0]
  Object.assign(r, { x: c.x, y: 0, z: c.z + Math.sign(c.vz) * 1.5, vx: 0, vy: 0, vz: 0, grounded: true, onRoof: false })
  stepMatch(m, 1 / 60)
  const ev = m.events.find(e => e.t === 'car' && e.who === 0); m.events.length = 0
  const st0 = r.stun, vy0 = r.vy, hv = Math.hypot(r.vx, r.vz)
  let t = 0, wired = false
  let k = 0
  while (r.stun > 0 && t < 5) { const before = r.stun; r.events.length = 0; stepRunner(r, { throttle: 1, wire: (k++ % 2) === 0, wireYaw: 0, moveDir: { x: 1, z: 0 } }, 1 / 60, world); if (r.rope && before > 1 / 60) wired = true; t += 1 / 60 }   // 押したり離したりしても、気絶の間は掛からない
  expect(ev && st0 === CARS.stun && vy0 > 5 && hv > 4 && !wired && Math.abs(t - 2) < 0.05, JSON.stringify({ ev: !!ev, st0, vy0, hv, wired, t }))
  return { stun: st0, flyUp: +vy0.toFixed(1), flySide: +hv.toFixed(1), stunSec: +t.toFixed(2) }
})
await t('車: 空中（足が屋根より上）・ワイヤー中・壁では当たらない', () => {
  const { m, rs, c } = carCase(), r = rs[0]
  const res = {}
  for (const [k, set] of [['air', { y: 2.2, grounded: false }], ['rope', { y: 0.5, grounded: false, rope: { x: c.x, y: 20, z: c.z, len: 19, t: 0 } }], ['wall', { y: 0.5, grounded: false, climbing: { nx: 1, nz: 0, top: 30 } }]]) {
    Object.assign(r, { x: c.x, z: c.z, vx: 0, vy: 0, vz: 0, rope: null, climbing: null, stun: 0, carCd: 0 }, set)
    res[k] = !!m.traffic.hitTest(r)
  }
  Object.assign(r, { x: c.x, z: c.z, y: 0.2, grounded: true, rope: null, climbing: null }); res.ground = !!m.traffic.hitTest(r)
  expect(!res.air && !res.rope && !res.wall && res.ground, JSON.stringify(res)); return res
})
await t('車: 気絶中の人は取れない（飛び込まれると取られる）', () => {
  const rs = [0, 1, 2, 3].map(i => createRunner({ id: 'p' + i, spawn: { x: CX + i * 60, y: 8, z: 700 } }))
  for (const r of rs) r.grounded = false
  const m = createMatch(world, rs, 1); m.t = 10; m.traffic = null
  rs[1].x = CX; rs[1].z = 702; rs[1].vz = -12; rs[1].stun = 1.5
  stepMatch(m, 1 / 60); const a = m.events.find(e => e.t === 'steal'); m.events.length = 0
  rs[1].stun = 0; rs[0].stun = 1.5; rs[1].z = 702; rs[1].vz = -12; rs[0].z = 700
  stepMatch(m, 1 / 60); const b = m.events.find(e => e.t === 'steal')
  expect(!a && b && b.by === 1, JSON.stringify({ a, b })); return true
})
await t('bot と車: 地面だけ走る人は何度もはねられ、空中で動く人と CPU はほとんど当たらない', () => {
  const out = execFileSync(process.execPath, ['tools/sim.mjs', '8'], { cwd: ROOT, encoding: 'utf8', timeout: 600000 })
  const get = k => { const l = out.split('\n').find(s => s.startsWith(k)); return { me: +l.match(/車 ([\d.]+)回/)[1], cpu: +l.match(/CPU車 ([\d.]+)回/)[1] } }
  const r = { skilled: get('skilled'), ground: get('ground'), human: get('human') }
  expect(r.ground.me >= 2 && r.skilled.me <= 0.5 && r.ground.me > r.human.me * 3 && r.skilled.cpu < 1 && r.ground.cpu < 1, JSON.stringify(r)); return r
})
// ---------------------------------------------------------------- 地面ワイヤー（2026-11-03 本人「空中に浮いてる間は地面にもワイヤーつけて加速」「地面をちゃんとタップしなあかん感じに」）
await t('地面ワイヤー: 地面にいる時は地面に掛からない。空中では掛かってはっきり速くなる（水平 +15m/s 以上・上限41は守る・瞬間移動しない）', () => {
  const g = createRunner({ id: 'g', spawn: { x: 0, y: 0, z: 760, yaw: 0 } })
  step(g, { wire: true, wireAt: { x: 0, y: 0, z: 790, ground: true } })
  const onGround = !!(g.rope && g.rope.ground)
  const res = {}
  for (const [k, y, v, tz] of [['low', 8, 15, 25], ['high', 14, 10, 40]]) {
    const r = createRunner({ id: 'a', spawn: { x: 0, y, z: 700, yaw: 0 } }); r.grounded = false; r.vz = v
    step(r, { wire: true, wireAt: { x: 0, y: 0, z: 700 + tz, ground: true } })
    const hooked = !!(r.rope && r.rope.ground)
    let hMax = 0, maxV = 0, maxStep = 0
    for (let i = 0; i < 180 && r.rope; i++) { const px = r.x, py = r.y, pz = r.z; step(r, {}); maxStep = Math.max(maxStep, Math.hypot(r.x - px, r.y - py, r.z - pz)); maxV = Math.max(maxV, Math.hypot(r.vx, r.vy, r.vz)); if (r.rope) hMax = Math.max(hMax, Math.hypot(r.vx, r.vz)) }
    res[k] = { hooked, start: v, hMax: +hMax.toFixed(1), maxV: +maxV.toFixed(2), maxStep: +maxStep.toFixed(2) }
  }
  const ok = Object.values(res).every(x => x.hooked && x.hMax >= x.start + 15 && x.maxV <= RUN.maxSpeed + 1e-6 && x.maxStep < 0.8)
  expect(!onGround && ok, JSON.stringify({ onGround, res })); return res
})
await t('地面ワイヤー: 床の近くで外れても上に跳ね返らず、そのまま着地して走る（前への勢いが少し残る）', () => {
  const r = createRunner({ id: 'a', spawn: { x: 0, y: 8, z: 700, yaw: 0 } }); r.grounded = false; r.vz = 15
  step(r, { wire: true, wireAt: { x: 0, y: 0, z: 725, ground: true } })
  let relY = null, rise = 0, landT = null, t = 0, upOnGround = 0, v05 = null, ev = null
  for (let i = 0; i < 240; i++) {
    step(r, { throttle: 1 }); t += 1 / 60
    if (!r.rope && relY == null) { relY = r.y; ev = r.events.find(e => e.t === 'unwire' && e.ground) }
    if (relY != null && landT == null) rise = Math.max(rise, r.y - relY)
    if (relY != null && landT == null && r.grounded) landT = t
    if (landT != null) { upOnGround = Math.max(upOnGround, r.y); if (v05 == null && t - landT >= 0.5) v05 = Math.hypot(r.vx, r.vz) }
  }
  expect(ev && !ev.high && rise < 0.05 && upOnGround < 0.05 && v05 > RUN.walk * 2, JSON.stringify({ ev, rise, upOnGround, v05 }))
  return { rise: +rise.toFixed(2), afterLand05: +v05.toFixed(1), walk: RUN.walk }
})
await t('地面ワイヤー: ワイヤーボタン（自動の狙い）では空中でも地面に掛からない・壁に張り付き中も掛からない', () => {
  let groundRopes = 0, tries = 0
  for (const [x, z] of [[0, 760], [-130, 700], [130, 900], [-260, 620], [260, 820]]) for (const yaw of [0, 1.6, 3.1, -1.6]) for (const y of [3, 12, 25]) {
    const r = createRunner({ id: 'a', spawn: { x, y, z, yaw } }); r.grounded = false; r.vy = -2
    step(r, { wire: true, wireYaw: yaw }); tries++
    if (r.rope && r.rope.ground) groundRopes++
  }
  const c = createRunner({ id: 'c', spawn: { x: 0, y: 6, z: 760 } }); c.grounded = false; c.climbing = { nx: 1, nz: 0, top: 30 }
  step(c, { wire: true, wireAt: { x: 10, y: 0, z: 770, ground: true } })
  expect(groundRopes === 0 && !(c.rope && c.rope.ground), JSON.stringify({ groundRopes, wall: c.rope })); return { tries, groundRopes }
})
await t('AI臭さチェック NG 0', () => {
  const out = execFileSync(process.execPath, [process.env.HOME + '/Desktop/claudecode/_shared/ai_tells.mjs', ROOT, '--json'], { encoding: 'utf8' })
  const j = JSON.parse(out); expect(j.ng === 0, JSON.stringify(j.items)); return j.items.map(i => i.key)
})

// ---------------------------------------------------------------- ブラウザ
const browser = await chromium.launch({ ...MUTE_LAUNCH, args: [...MUTE_LAUNCH.args, ...GL] })
const p = await open(browser)
await t('起動時にエラーが出ない', async () => { expect(p.errs.length === 0, p.errs.join('|')) })
await t('ロード画面: 開いた直後に雰囲気の絵と進み具合が出て、読み込みが終わると消える', async () => {
  const q2 = await browser.newPage(); await q2.goto(URL0, { waitUntil: 'domcontentloaded' })
  const first = await q2.evaluate(() => { const b = document.getElementById('boot'); return { shown: !b.classList.contains('hidden') && getComputedStyle(b).display !== 'none', svg: !!b.querySelector('svg'), bar: !!b.querySelector('.bt-bar') } })
  await q2.waitForFunction(() => window.__ttReady, null, { timeout: 20000 }); await q2.waitForTimeout(500)
  const last = await q2.evaluate(() => { const b = document.getElementById('boot'); return { hidden: b.classList.contains('hidden'), p: b.style.getPropertyValue('--p') } })
  await q2.close()
  expect(first.shown && first.svg && first.bar && last.hidden && +last.p === 1, JSON.stringify({ first, last })); return { first, last }
})
await t('ブラウザの拡大が起きない', async () => {
  const r = await p.evaluate(() => {
    const vp = document.querySelector('meta[name=viewport]').content
    const g = new Event('gesturestart', { cancelable: true }); document.dispatchEvent(g)
    const w = new WheelEvent('wheel', { ctrlKey: true, deltaY: -10, bubbles: true, cancelable: true }); window.dispatchEvent(w)
    const k = new KeyboardEvent('keydown', { key: '+', ctrlKey: true, bubbles: true, cancelable: true }); window.dispatchEvent(k)
    return { vp, gesture: g.defaultPrevented, wheel: w.defaultPrevented, key: k.defaultPrevented, ta: getComputedStyle(document.documentElement).touchAction, us: getComputedStyle(document.body).userSelect }
  })
  expect(/user-scalable=no/.test(r.vp) && r.gesture && r.wheel && r.key && r.ta === 'manipulation' && r.us === 'none', JSON.stringify(r))
})
await t('OGP 一式がある', async () => {
  const r = await p.evaluate(() => ['og:title', 'og:description', 'og:image', 'og:url', 'og:type'].map(k => !!document.querySelector(`meta[property="${k}"]`)).concat(!!document.querySelector('meta[name="twitter:card"]')))
  expect(r.every(Boolean), JSON.stringify(r))
})
await t('タイトルの後ろで CPU 4人が飛んでいる', async () => {
  const a = await p.evaluate(() => tt.m.players.map(q => [q.r.x, q.r.z]))
  await p.waitForTimeout(2000)
  const b = await p.evaluate(() => tt.m.players.map(q => [q.r.x, q.r.z]))
  const moved = a.filter((v, i) => Math.hypot(v[0] - b[i][0], v[1] - b[i][1]) > 2).length
  expect(moved >= 3, moved); return { moved }
})
await t('始める: 物干しに4人の手ぬぐいが1本ずつ・時計が3:00', async () => {
  await p.click('#btnStart'); await p.evaluate(() => tt.dbg.pause(true)); await p.evaluate(() => tt.dbg.step(3))
  const r = await p.evaluate(() => ({ pegs: [...document.querySelectorAll('.peg')].map(e => e.querySelectorAll('.towels i').length), clock: document.getElementById('clockT').textContent, mode: tt.mode }))
  expect(r.mode === 'play' && r.pegs.join() === '1,1,1,1' && /^(3:00|2:59)$/.test(r.clock), JSON.stringify(r)); return r
})
await t('画面タッチ: ビルに掛かる／遠すぎる所を押すと届く範囲に掛かる（届く物が無ければ×）', async () => {
  const r = await p.evaluate(() => {
    const me = tt.me.r
    tt.dbg.freezeCpu(true)
    tt.dbg.teleport(0, 0, 690, 0); tt.dbg.step(30)
    const cam = tt.camera
    const toScreen = (x, y, z) => { const V = new cam.position.constructor(x, y, z).project(cam); return { sx: (V.x * 0.5 + 0.5) * innerWidth, sy: (-V.y * 0.5 + 0.5) * innerHeight } }
    for (let sy = 200; sy < 600 && !me.rope; sy += 40) for (let sx = 40; sx < 360 && !me.rope; sx += 40) { tt.log.length = 0; tt.dbg.pressWire(sx, sy); tt.dbg.step(1) }
    const gotNear = !!me.rope, lenNear = me.rope ? Math.hypot(me.rope.x - me.x, me.rope.y - me.y, me.rope.z - me.z) : 0
    tt.dbg.teleport(0, 0, 690, 0); tt.dbg.step(30)
    // 画面の中で、当たる建物が 80m より遠い所を探してタッチする
    let far = null
    const V = cam.position.constructor
    for (let sy = 90; sy < 500 && !far; sy += 12) for (let sx = 20; sx < 370 && !far; sx += 12) {
      const v = new V((sx / innerWidth) * 2 - 1, -(sy / innerHeight) * 2 + 1, 0.5).unproject(cam).sub(cam.position).normalize()
      const h = tt.rayHit(tt.world, cam.position.x, cam.position.y, cam.position.z, v.x, v.y, v.z, 400)
      if (h && Math.hypot(h.x - me.x, h.y - me.y, h.z - me.z) > 80) far = { sx, sy, d: Math.hypot(h.x - me.x, h.y - me.y, h.z - me.z) }
    }
    tt.log.length = 0
    tt.dbg.pressWire(far.sx, far.sy); tt.dbg.step(2)
    const miss = tt.log.find(e => e.t === 'wireMiss')
    const farLen = me.rope ? Math.hypot(me.rope.x - me.x, me.rope.y - me.y, me.rope.z - me.z) : 0
    return { gotNear, lenNear: Math.round(lenNear), farD: far && Math.round(far.d), farRope: !!me.rope, farLen: Math.round(farLen), miss: !!(miss && miss.far), missShown: !document.getElementById('miss').classList.contains('hidden') }
  })
  expect(r.gotNear && r.lenNear <= 72 && (r.farRope ? r.farLen <= 73 : r.miss && r.missShown), JSON.stringify(r)); return r
})
await t('相手に飛び込むと手ぬぐいを取る（物干しの本数と文字が変わる）', async () => {
  const r = await p.evaluate(() => {
    const P = tt.m.players; tt.log.length = 0; tt.m.t = 10
    tt.dbg.teleport(0, 10, 700, 0); const me = P[0].r; me.grounded = false; me.vz = 14
    Object.assign(P[1].r, { x: 0, y: 10, z: 701.8, vx: 0, vy: 0, vz: 0, grounded: false, rope: null, climbing: null })
    tt.dbg.step(2)
    const ev = tt.log.find(e => e.t === 'steal')
    return { ev, pegs: [...document.querySelectorAll('.peg')].map(e => e.querySelectorAll('.towels i').length), say: document.getElementById('say').textContent, model: tt.dbg.models[0].tails }
  })
  expect(r.ev && r.ev.by === 0 && r.pegs[0] === 2 && r.pegs[1] === 0 && /取った|Grabbed/.test(r.say) && r.model === 2, JSON.stringify(r)); return { say: r.say, pegs: r.pegs }
})
await t('通りに居続けると手ぬぐいが光り、注意が出る', async () => {
  const r = await p.evaluate(() => { tt.m.t = 20; tt.dbg.teleport(0, 0, 640, 0); tt.dbg.step(120); return { glow: tt.me.glow, warn: !document.getElementById('glowWarn').classList.contains('hidden'), peg: document.querySelector('.peg[data-i="0"]').classList.contains('glow') } })
  expect(r.glow && r.warn && r.peg, JSON.stringify(r)); return r
})
await t('時間で暗くなる（昼→夕方→夜）', async () => {
  const shots = []
  for (const f of [0.05, 0.6, 0.97]) {
    await p.evaluate(f => { tt.dbg.setTime(f); tt.dbg.teleport(0, 30, 650, 0); tt.dbg.step(2) }, f)
    await p.screenshot({ path: `${ROOT}/shots/time-${Math.round(f * 100)}.png` })
    shots.push(await p.evaluate(() => { const c = document.querySelector('#view canvas'), x = document.createElement('canvas'); x.width = 40; x.height = 80; const g = x.getContext('2d'); g.drawImage(c, 0, 0, 40, 80); const d = g.getImageData(0, 0, 40, 80).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return Math.round(s / (d.length / 4) / 3) }))
  }
  expect(shots[0] > shots[1] && shots[1] > shots[2] && shots[2] > 12, JSON.stringify(shots)); return { brightness: shots }
})
await t('3分たつと順位発表（表彰台・順位・Xのリンク）', async () => {
  await p.evaluate(() => { tt.dbg.setTime(0.999); tt.dbg.step(120) }); await p.evaluate(() => tt.dbg.pause(false)); await p.waitForTimeout(2500)
  const r = await p.evaluate(() => ({ mode: tt.mode, shown: !document.getElementById('result').classList.contains('hidden'), w: document.getElementById('podium').width, rank: document.getElementById('rankBig').textContent, post: document.getElementById('btnPost').href }))
  expect(r.mode === 'result' && r.shown && r.w === 720 && r.rank.length > 0 && /twitter\.com\/intent/.test(r.post), JSON.stringify(r)); return { rank: r.rank }
})
await t('何もしない3分は勝てない（0本・3位以下。車で CPU も取られるので、同じ0本の CPU とは取られた数の差で並ぶ）', async () => {
  await p.click('#btnAgain'); await p.evaluate(() => tt.dbg.pause(true))
  await p.evaluate(() => { tt.dbg.teleport(0, 0, 640); tt.dbg.step(60 * 182) }); await p.evaluate(() => tt.dbg.pause(false)); await p.waitForTimeout(2500)
  const r = await p.evaluate(() => ({ mode: tt.mode, rank: window.__lastRank, tails: tt.me.tails }))
  expect(r.mode === 'result' && r.rank >= 3 && r.tails === 0, JSON.stringify(r)); return r
})
await t('音: 鳴らした回数が数えられ、テスト中は実際に無音', async () => {
  const r = await p.evaluate(() => ({ calls: window.__soundCalls, played: Object.keys(Snd.played).length, ok: window.__muteOk() }))
  expect(r.calls > 0 && r.played >= 5 && r.ok, JSON.stringify(r)); return r
})
await t('英語に切り替わる', async () => {
  await p.evaluate(() => tt.toTitle()); await p.evaluate(() => { document.getElementById('btnLang').click(); document.querySelector('#langMenu [data-l="en"]').click() })
  const r = await p.evaluate(() => ({ start: document.getElementById('btnStart').textContent, logo: document.querySelector('.logo').textContent, lang: document.documentElement.lang }))
  expect(r.start === 'Play' && r.lang === 'en' && /Tail Tag/.test(r.logo), JSON.stringify(r))
  await p.evaluate(() => { document.getElementById('btnLang').click(); document.querySelector('#langMenu [data-l="ja"]').click() })
})
await t('韓国語: 一覧で ja/en/ko を選べる・外を押すと閉じる・鍵の抜けとかな残りなし・通し', async () => {
  const JP = /[ぁ-んァ-ヶ一-龠「」]/
  const cov = await p.evaluate(() => { const T = tt.T, miss = [], kana = []; const K = /[ぁ-んァ-ヶ一-龠「」]/; const walk = (a, b, path) => { if (typeof a === 'string') { if (typeof b !== 'string') miss.push(path); else if (K.test(b)) kana.push(path) } else if (typeof a === 'function') { if (typeof b !== 'function') miss.push(path); else if (K.test(String(b(1, 2, 3, 4)))) kana.push(path) } else if (a && typeof a === 'object') { if (!b) miss.push(path); else for (const k in a) walk(a[k], b[k], path + '.' + k) } }; for (const k in T.ja) walk(T.ja[k], T.ko[k], k); return { miss, kana } })
  expect(!cov.miss.length && !cov.kana.length, JSON.stringify(cov))
  const pick = async l => { await p.evaluate(() => document.getElementById('btnLang').click()); const open = await p.evaluate(() => !document.getElementById('langMenu').hidden); await p.evaluate(l => document.querySelector(`#langMenu [data-l="${l}"]`).click(), l); return open + ':' + await p.evaluate(() => document.documentElement.lang + ':' + document.getElementById('btnLang').textContent) }
  const seq = [await pick('en'), await pick('ko'), await pick('ja'), await pick('ko')]
  expect(seq.join() === 'true:en:EN,true:ko:한국,true:ja:JA,true:ko:한국', seq.join())
  await p.evaluate(() => document.getElementById('btnLang').click()); await p.mouse.click(5, 300); expect(await p.evaluate(() => document.getElementById('langMenu').hidden), 'outside click closes')
  const ui = await p.evaluate(() => document.body.innerText + [...document.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join(' '))
  expect(!JP.test(ui) && /[가-힣]/.test(ui), ui.slice(0, 200))
  await p.click('#btnHow'); const how = await p.evaluate(() => document.getElementById('howList').innerText + document.querySelector('.credit').innerText); await p.click('[data-close]'); expect(!JP.test(how), how.slice(0, 120))
  await p.evaluate(() => { document.getElementById('btnLang').click(); document.querySelector('#langMenu [data-l="ja"]').click() })
  const q = await open(browser, { hasTouch: true, isMobile: true }, '?lang=ko')
  await q.click('#btnStart'); await q.waitForTimeout(700); const hud = await q.evaluate(() => document.body.innerText); expect(!JP.test(hud), JSON.stringify(hud.match(/.{0,12}[ぁ-んァ-ヶ一-龠「」]+.{0,8}/g)))
  await q.evaluate(() => tt.showResult()); await q.waitForTimeout(900)
  const end = await q.evaluate(() => document.body.innerText + (document.getElementById('tmSupport') || {}).textContent + (document.getElementById('tmHome') || {}).textContent)
  expect(!JP.test(end) && /[가-힣]/.test(end), end.slice(0, 300))
  await q.screenshot({ path: `${ROOT}/shots/ko-result.png` })
  await q.context().close()
  return end.replace(/\s+/g, ' ').slice(0, 80)
})
await t('韓国語: ?lang=ko と韓国語の端末で韓国語で開く', async () => {
  const c = await browser.newContext({ locale: 'ko-KR', viewport: { width: 390, height: 844 } }); await muteContext(c); const a = await c.newPage(); await a.goto(URL0); await a.waitForFunction(() => window.__ttReady, null, { timeout: 20000 })
  const k1 = await a.evaluate(() => [document.documentElement.lang, document.getElementById('btnLang').textContent, document.getElementById('btnStart').textContent]); await c.close()
  const c2 = await browser.newContext({ locale: 'ja-JP', viewport: { width: 390, height: 844 } }); await muteContext(c2); const b = await c2.newPage(); await b.goto(URL0 + '?lang=ko'); await b.waitForFunction(() => window.__ttReady, null, { timeout: 20000 })
  const k2 = await b.evaluate(() => document.documentElement.lang); await c2.close()
  expect(k1[0] === 'ko' && /[가-힣]/.test(k1[2]) && k2 === 'ko', JSON.stringify({ k1, k2 })); return { k1, k2 }
})
await t('車: 通りに車が描かれ（InstancedMesh）、はねられると2秒くらくら（星・文字・録音の音）', async () => {
  await p.click('#btnStart'); await p.evaluate(() => { tt.dbg.pause(true); tt.dbg.freezeCpu(true) })
  const r = await p.evaluate(() => {
    tt.log.length = 0
    const c = tt.m.traffic.cars.find(c => c.line.dx === 0 && c.z > 700 && c.z < 850 && Math.abs(c.x) < 300)
    tt.dbg.teleport(c.x, 0, c.z + Math.sign(c.vz) * 3, 0); const s0 = Snd.played.car || 0
    tt.dbg.step(2)
    const ev = tt.log.find(e => e.t === 'car' && e.who === 0)
    return { ev: !!ev, stun: +tt.me.r.stun.toFixed(2), say: document.getElementById('say').textContent, car: (Snd.played.car || 0) - s0, dizzy: Snd.played.dizzy || 0, calls: tt.carsDraw.drawCalls, inst: tt.carsDraw.drawCalls > 0 }
  })
  expect(r.ev && r.stun > 1.9 && /車|car/.test(r.say) && r.car >= 1 && r.inst, JSON.stringify(r)); return r
})
await t('スワイプの見回し感度（横 0.00792・縦 0.00528）。115px 動かすと 0.9108rad 回る', async () => {
  const r = await p.evaluate(() => {
    tt.cam.hd = 0; tt.cam.pitch = 0.1
    const c = document.querySelector('#view canvas'), ev = (type, x, y) => (type === 'pointerdown' ? c : window).dispatchEvent(new PointerEvent(type, { pointerId: 31, clientX: x, clientY: y, bubbles: true }))
    ev('pointerdown', 200, 400); ev('pointermove', 215, 400); ev('pointermove', 315, 450); ev('pointerup', 315, 450)
    return { yaw: tt.LOOK.yaw, pitch: tt.LOOK.pitch, hd: +(-tt.cam.hd).toFixed(4), dp: +(tt.cam.pitch - 0.1).toFixed(4) }
  })
  expect(r.yaw === 0.00792 && r.pitch === 0.00528 && Math.abs(r.hd - 115 * 0.00792) < 1e-6 && Math.abs(r.dp - 50 * 0.00528) < 1e-6, JSON.stringify(r)); return r
})
await t('地面ワイヤー（画面）: 空中で道をタップすると地面に掛かる。地面に立っている時と、ワイヤーボタンでは地面に掛からない。建物をタップした時は建物', async () => {
  const r = await p.evaluate(() => {
    const me = tt.me.r, out = {}
    me.stun = 0; me.carCd = 99   // 前のテストの気絶を消し、車にも当たらないように
    tt.dbg.teleport(-130 + 1, 16, 760, 0); me.grounded = false; tt.cam.hd = 0; tt.cam.pitch = 0.5; tt.dbg.step(20); me.y = 16; me.vy = 0; me.rope = null
    // 画面の下の方（道）を探してタップ
    let pt = null
    for (let sy = innerHeight - 260; sy > 300 && !pt; sy -= 20) { const h = tt.dbg.tapTarget(innerWidth / 2, sy); if (h && h.ground && h.y < 0.5) pt = { sy, h } }
    out.found = !!pt
    tt.dbg.pressWire(innerWidth / 2, pt.sy); tt.dbg.step(1); out.airGround = !!(me.rope && me.rope.ground)
    me.rope = null; tt.dbg.teleport(-130 + 1, 0, 760, 0); tt.dbg.step(5); tt.cam.pitch = 0.5
    tt.dbg.pressWire(innerWidth / 2, pt.sy); tt.dbg.step(1); out.standGround = !!(me.rope && me.rope.ground)
    me.rope = null; tt.dbg.teleport(-130 + 1, 16, 760, 0); me.grounded = false; tt.dbg.wireAuto(); tt.dbg.step(1); out.buttonGround = !!(me.rope && me.rope.ground)
    // 建物の壁: 画面の真ん中より上で、建物に当たる所
    let bt = null
    for (let sy = 120; sy < innerHeight / 2 && !bt; sy += 20) for (let sx = 30; sx < innerWidth - 30 && !bt; sx += 30) { const h = tt.dbg.tapTarget(sx, sy); if (h && !h.ground && !h.pole) bt = h }
    out.building = !!bt && !bt.ground
    return out
  })
  expect(r.found && r.airGround && !r.standGround && !r.buttonGround && r.building, JSON.stringify(r)); return r
})
await t('エラーが出ていない（通しのあと）', async () => { expect(p.errs.length === 0, p.errs.join('|')) })
await p.close()

// ---------------------------------------------------------------- 向き（スマホ）: カメラを何周回しても、スティックの左は画面の左（2026-11-02 本人「1周回ったら左のはずが右に動く」）
{
  const q = await open(browser, { hasTouch: true, isMobile: true })
  await t('向き: カメラを0〜720°以上回しても、地上・空中・ワイヤー中でスティックの上下左右＝画面の上下左右（84通り）', async () => {
    const out = await q.evaluate(() => {
      tt.start(3); tt.dbg.freezeCpu(true); tt.dbg.pause(true)
      const res = [], r = tt.me.r
      const hds = [0, 1.2, Math.PI, 4.4, Math.PI * 2 + 0.5, -2.5, Math.PI * 4 + 2]
      const dirs = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }
      const run = (scen, hd, sx, sy) => {
        tt.dbg.setTime(0)
        const Y = scen === 'ground' ? 0 : 25
        tt.cam.hd = hd; tt.cam.userT = performance.now()
        for (let i = 0; i < 120; i++) { tt.dbg.teleport(0, Y, 650, 0); tt.dbg.step(1) }
        tt.dbg.teleport(0, Y, 650, 0)
        if (scen !== 'ground') { r.vz = 12; r.vx = 0; r.vy = 0; r.grounded = false }
        if (scen === 'rope') r.rope = { x: 0, y: 50, z: 658, len: Math.hypot(50 - 26.2, 8) + 0.3, t: 1 }
        tt.dbg.step(1)
        const e = tt.camera.matrixWorld.elements
        let rx = e[0], rz = e[2], fx = -e[8], fz = -e[10]; const l1 = Math.hypot(rx, rz), l2 = Math.hypot(fx, fz); rx /= l1; rz /= l1; fx /= l2; fz /= l2
        const x0 = r.x, z0 = r.z
        if (sx || sy) { tt.dbg.stick.id = 99; tt.dbg.stick.x = sx; tt.dbg.stick.y = sy }
        tt.dbg.step(36)
        tt.dbg.stick.id = null; tt.dbg.stick.x = tt.dbg.stick.y = 0
        const dx = r.x - x0, dz = r.z - z0
        return { side: dx * rx + dz * rz, fwd: dx * fx + dz * fz }
      }
      for (const scen of ['ground', 'air', 'rope']) for (const hd of hds) {
        const base = run(scen, hd, 0, 0)
        for (const [nm, [sx, sy]] of Object.entries(dirs)) { const m = run(scen, hd, sx, sy); res.push({ scen, hd: +hd.toFixed(2), nm, side: m.side - base.side, fwd: m.fwd - base.fwd }) }
      }
      tt.dbg.pause(false)
      return res
    })
    const bad = out.filter(o => { const main = o.nm === 'left' ? -o.side : o.nm === 'right' ? o.side : o.nm === 'up' ? o.fwd : -o.fwd; const other = o.nm === 'left' || o.nm === 'right' ? Math.abs(o.fwd) : Math.abs(o.side); return !(main > 0.3 && main > other * 0.6) })
    expect(bad.length === 0, JSON.stringify(bad.slice(0, 3)))
    return { cases: out.length }
  })
  await t('向き: 壁に張り付いている時も、スティックの左右＝画面の左右（カメラを壁の両側・何周回しても）', async () => {
    const out = await q.evaluate(() => {
      tt.toTitle(); tt.start(4); tt.dbg.freezeCpu(true); tt.dbg.pause(true)
      const r = tt.me.r, res = []
      // 一番近い建物の壁を探して張り付く
      const W = tt.world, b = W.colliders.filter(o => o.kind === 'building' && o.y1 > 20 && !o.yaw).sort((a, c) => Math.hypot(a.cx, a.cz - 650) - Math.hypot(c.cx, c.cz - 650))[0]
      const wx = b.cx, wz = b.cz - b.hl, nx = 0, nz = -1   // 南側の面（-z を向く）
      for (const hd of [0, 0.6, -0.6, Math.PI * 2 + 0.3, Math.PI * 4 - 0.4]) for (const sx of [-1, 1]) {
        tt.dbg.setTime(0)
        tt.cam.hd = hd; tt.cam.userT = performance.now()
        for (let i = 0; i < 90; i++) { tt.dbg.teleport(wx, 8, wz - 0.6, 0); r.climbing = { nx, nz, top: b.y1, obj: b }; r.grounded = false; tt.dbg.step(1) }
        const e = tt.camera.matrixWorld.elements; let rx = e[0], rz = e[2]; const l = Math.hypot(rx, rz); rx /= l; rz /= l
        const x0 = r.x, z0 = r.z
        tt.dbg.stick.id = 99; tt.dbg.stick.x = sx; tt.dbg.stick.y = 0; tt.dbg.step(30); tt.dbg.stick.id = null; tt.dbg.stick.x = 0
        res.push({ hd: +hd.toFixed(2), sx, side: (r.x - x0) * rx + (r.z - z0) * rz, climbing: !!r.climbing })
      }
      tt.dbg.pause(false)
      return res
    })
    const bad = out.filter(o => !(o.side * o.sx > 0.3))
    expect(bad.length === 0, JSON.stringify(bad.slice(0, 3)))
    return { cases: out.length }
  })
  await t('ワイヤーボタン: 近くに取れる相手がいればその方へ掛かり（かんたん）、頭の上に輪が出る。むずかしいでは画面の前へ', async () => {
    const r = await q.evaluate(() => {
      const out = {}
      for (const lv of ['easy', 'hard']) {
        tt.toTitle(); tt.setLevel(lv); tt.start(5); tt.dbg.freezeCpu(true); tt.dbg.pause(true)
        const me = tt.me.r, rival = tt.m.players[1].r
        // 自分は通りの真ん中、カメラは北向き。相手は右後ろ（南東）40m の空中
        tt.cam.hd = 0; tt.cam.userT = performance.now()
        for (let i = 0; i < 60; i++) { tt.dbg.teleport(0, 0, 690, 0); tt.dbg.step(1) }
        Object.assign(rival, { x: 28, y: 14, z: 662, vx: 0, vy: 0, vz: 0, grounded: false, rope: null })
        tt.dbg.step(1)
        const lt = tt.lockTarget()
        tt.dbg.wireAuto(); tt.dbg.step(2)
        const a = me.rope
        const e = tt.camera.matrixWorld.elements; let fx = -e[8], fz = -e[10]; const l = Math.hypot(fx, fz); fx /= l; fz /= l
        out[lv] = { lock: !!lt, rope: !!a, towardRival: a ? ((a.x - me.x) * (rival.x - me.x) + (a.z - me.z) * (rival.z - me.z)) / (Math.hypot(a.x - me.x, a.z - me.z) * Math.hypot(rival.x - me.x, rival.z - me.z)) : null, towardScreen: a ? ((a.x - me.x) * fx + (a.z - me.z) * fz) / Math.hypot(a.x - me.x, a.z - me.z) : null }
      }
      tt.setLevel('easy'); tt.dbg.pause(false)
      return out
    })
    expect(r.easy.lock && r.easy.rope && r.easy.towardRival > 0.5 && !r.hard.lock && r.hard.rope && r.hard.towardScreen > 0.3, JSON.stringify(r))
    return r
  })
  await t('相手の強さ: 既定は かんたん。選ぶと保存され、CPU の強さが変わる', async () => {
    const r = await q.evaluate(() => {
      localStorage.removeItem('tt.level'); tt.toTitle()
      const sel = () => document.querySelector('#level [aria-checked=true]').dataset.lv
      const a = { def: tt.level, shown: sel() }
      document.querySelector('#level [data-lv=hard]').click()
      a.after = sel(); a.saved = localStorage.getItem('tt.level')
      tt.start(6); a.level = tt.m.level
      document.querySelector('#level [data-lv=easy]').click(); tt.toTitle(); document.querySelector('#level [data-lv=easy]').click()
      return a
    })
    expect(r.def === 'easy' && r.shown === 'easy' && r.after === 'hard' && r.saved === 'hard' && r.level === 'hard', JSON.stringify(r))
  })
  await t('向きのテストでエラーなし', async () => { expect(q.errs.length === 0, q.errs.join('|')) })
  await q.close()
}

// ---------------------------------------------------------------- 6サイズ × 全画面
const SIZES = [[360, 640, 'small'], [390, 844, 'phone'], [844, 390, 'land'], [667, 375, 'land-se'], [768, 1024, 'tab'], [1440, 900, 'pc']]
for (const [w, h, name] of SIZES) {
  const touch = name !== 'pc'
  const q = await open(browser, { viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && name !== 'tab' })
  const views = {}
  await q.waitForTimeout(600)
  views.title = await fit(q); await q.screenshot({ path: `${ROOT}/shots/fit-${name}-title.png` })
  await q.click('#btnHow'); views.how = await fit(q); await q.screenshot({ path: `${ROOT}/shots/fit-${name}-how.png` }); await q.click('[data-close]')
  await q.click('#btnStart'); await q.waitForTimeout(900); views.play = await fit(q); await q.screenshot({ path: `${ROOT}/shots/fit-${name}-play.png` })
  await q.click('#btnPause'); views.pause = await fit(q); await q.click('#btnResume')
  await q.evaluate(() => tt.showResult()); await q.waitForTimeout(900); views.result = await fit(q); await q.screenshot({ path: `${ROOT}/shots/fit-${name}-result.png` })
  for (const [v, r] of Object.entries(views)) await t(`一画面に収まる・重ならない ${name} ${w}x${h} ${v}`, async () => { expect(!r.over.length, JSON.stringify(r)) })
  await t(`${name}: はみ出し・エラーなし`, async () => { const o = await overflow(q); expect(o.sw <= o.W && !o.bad.length && !q.errs.length, JSON.stringify(o) + q.errs.join('|')) })
  await q.close()
}
{
  const q = await open(browser, { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true }, '?lang=ko'); const views = {}
  await q.waitForTimeout(600); views.title = await fit(q); await q.screenshot({ path: `${ROOT}/shots/ko-small-title.png` })
  await q.click('#btnHow'); views.how = await fit(q); await q.screenshot({ path: `${ROOT}/shots/ko-small-how.png` }); await q.click('[data-close]')
  await q.click('#btnStart'); await q.waitForTimeout(900); views.play = await fit(q); await q.screenshot({ path: `${ROOT}/shots/ko-small-play.png` })
  await q.evaluate(() => tt.showResult()); await q.waitForTimeout(900); views.result = await fit(q); await q.screenshot({ path: `${ROOT}/shots/ko-small-result.png` })
  for (const [v, r] of Object.entries(views)) await t(`韓国語 360x640: 収まる ${v}`, async () => { expect(!r.over.length, JSON.stringify(r)) })
  await t('韓国語 360x640: はみ出し・エラーなし', async () => { const o = await overflow(q); expect(o.sw <= o.W && !o.bad.length && !q.errs.length, JSON.stringify(o) + q.errs.join('|')) })
  await q.close()
}
await browser.close()

// ---------------------------------------------------------------- WebKit（iPhone 相当）
const wb = await webkit.launch(), wp = await open(wb, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
await t('WebKit: 2本指の touchmove を止める', async () => {
  const r = await wp.evaluate(() => { const e = new Event('touchmove', { cancelable: true, bubbles: true }); Object.defineProperty(e, 'touches', { value: [{}, {}] }); document.body.dispatchEvent(e); return e.defaultPrevented })
  expect(r, r)
})
await t('WebKit: タップで始まってスマホ操作が出る（巻取・跳ぶボタンは無い、大きいワイヤーボタンだけ）・実際には無音', async () => {
  await wp.tap('#btnStart'); await wp.waitForTimeout(1200)
  const r = await wp.evaluate(() => ({ mode: tt.mode, touch: !document.getElementById('touch').classList.contains('hidden'), btns: [...document.querySelectorAll('.tbtn')].map(b => b.dataset.k), mute: window.__muteOk(), calls: window.__soundCalls }))
  expect(r.mode === 'play' && r.touch && r.btns.join() === 'wire' && r.mute, JSON.stringify(r)); return r
})
await t('WebKit: 左スティックは左下に固定（触った所に動かない）・倒すと進む・左の上の方を触ってもスティックにならない', async () => {
  const st0 = await wp.locator('#stick').boundingBox()
  const x0 = await wp.evaluate(() => [tt.me.r.x, tt.me.r.z])
  const cx = st0.x + st0.width / 2, cy = st0.y + st0.height / 2
  const ev = (type, x, y) => wp.evaluate(({ type, x, y }) => document.getElementById('stickZone').dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: x, clientY: y, bubbles: true, pointerType: 'touch' })), { type, x, y })
  await ev('pointerdown', cx + 25, cy - 10); const st1 = await wp.locator('#stick').boundingBox()
  await ev('pointermove', cx, cy - 50)
  await wp.waitForTimeout(1200)
  const x1 = await wp.evaluate(() => [tt.me.r.x, tt.me.r.z])
  const st2 = await wp.locator('#stick').boundingBox()
  await ev('pointerup', cx, cy - 50)
  const d = Math.hypot(x1[0] - x0[0], x1[1] - x0[1])
  const same = [st1, st2].every(b => Math.abs(b.x - st0.x) < 0.5 && Math.abs(b.y - st0.y) < 0.5)
  // 左の上の方（スティックから遠い所）: スティックは握られない
  const far = await wp.evaluate(() => { const v = innerHeight * 0.3, el = document.elementFromPoint(40, v); return { zone: !!(el && el.closest('#stickZone')) } })
  const vp = wp.viewportSize()
  const inView = st0.x >= 0 && st0.y + st0.height <= vp.height
  expect(d > 3 && same && !far.zone && inView, JSON.stringify({ d, same, far, st0 })); return { moved: +d.toFixed(1), fixedAt: [Math.round(cx), Math.round(cy)] }
})
await t('WebKit: 右下の大きいワイヤーボタンで掛かって、もう一回で離れる', async () => {
  await wp.evaluate(() => { tt.me.r.rope = null })
  await wp.tap('.tbtn[data-k=wire]'); await wp.waitForTimeout(300)
  const a = await wp.evaluate(() => !!tt.me.r.rope)
  await wp.tap('.tbtn[data-k=wire]'); await wp.waitForTimeout(300)
  const b = await wp.evaluate(() => !!tt.me.r.rope)
  expect(a && !b, JSON.stringify({ hooked: a, after: b })); return true
})
await t('WebKit: エラーなし', async () => { expect(wp.errs.length === 0, wp.errs.join('|')) })
// ---- ページを離れた時の音（2026-11-11 横丁へ移っても BGM が鳴り続けた。sfx.js に止める処理が無かった）。音は鳴らさず、再生中のループの数で見る
await (async (ap, other, ready, tapXY) => {
  const e0 = ap.errs.length
  await t('WebKit: 裏に回ると BGM と環境音が止まり suspend。戻っても触るまで鳴らない（bfcache の pageshow でも）', async () => {
    await ap.waitForFunction(() => Snd.playing().length >= 1, null, { timeout: 15000 })
    const r = await ap.evaluate(async () => {
      const c = Snd.ctx; let sus = 0; const os = c.suspend; c.suspend = function () { sus++; return os.call(this) }
      const before = Snd.playing().length, w0 = Snd.life.wake
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'))
      const hid = { away: Snd.away, playing: Snd.playing().length, sus, gain: Snd.master.gain.value }
      const fx = Object.keys(Snd.files)[0], url = Object.values(Snd.loops).find(l => l && l.url).url
      const pl = fx ? Snd.play(fx) : null; Snd.loop('awayTest', url, 0.2)   // 裏にいる間の音は鳴らさない
      await new Promise(r => setTimeout(r, 400)); const quiet = Snd.playing().length
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      await new Promise(r => setTimeout(r, 400)); const back = { away: Snd.away, playing: Snd.playing().length, gain: Snd.master.gain.value, state: c.state }
      Snd.loop('awayTest', null); c.suspend = os
      return { before, w0, hid, pl: pl === null, quiet, back }
    })
    const xy = await tapXY(ap); await ap.touchscreen.tap(xy.x, xy.y); await ap.waitForTimeout(700)
    const after = await ap.evaluate(() => ({ away: Snd.away, playing: Snd.playing().length, wake: Snd.life.wake, mute: window.__muteOk() }))
    expect(r.before >= 1 && r.hid.away && r.hid.playing === 0 && r.hid.sus >= 1 && r.hid.gain === 0 && r.pl && r.quiet === 0 && r.back.away && r.back.playing === 0 && r.back.gain === 0 && r.back.state !== 'running' && !after.away && after.playing >= 1 && after.wake === r.w0 + 1 && after.mute, JSON.stringify({ r, after }))
    return { before: r.before, hidden: r.hid.playing, back: r.back.playing, touched: after.playing }
  })
  await t('WebKit: 横丁へ移る（pagehide）と止まり、戻るで戻っても鳴っていない', async () => {
    await ap.evaluate(() => addEventListener('pagehide', () => { try { sessionStorage.setItem('awayHide', JSON.stringify({ away: Snd.away, playing: Snd.playing().length })) } catch (e) {} }))
    await ap.goto(URL0 + other); await ap.waitForTimeout(300)
    const h = JSON.parse(await ap.evaluate(() => sessionStorage.getItem('awayHide')) || '{}')
    await ap.goBack(); await ap.waitForFunction(ready, null, { timeout: 30000 }); await ap.waitForTimeout(800)
    const back = await ap.evaluate(() => ({ playing: Snd.playing().length, ctx: Snd.ctx ? Snd.ctx.state : 'none' }))
    expect(h.away && h.playing === 0 && back.playing === 0 && back.ctx !== 'running', JSON.stringify({ h, back })); return { h, back }
  })
  // 移る時に読み込み途中の音が中断されるのは数えない
  await t('WebKit: 離れる・戻るでエラーなし', async () => { const e = ap.errs.slice(e0).filter(s => !/^reqfail |__away__|status of 404/.test(s)); expect(!e.length, e.join('|')) })
})(wp, '__away__', () => window.__ttReady, p => ({ x: Math.round(p.viewportSize().width / 2), y: 6 }))
{
  const wk = await open(wb, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, '?lang=ko')
  await wk.waitForTimeout(500); await wk.screenshot({ path: `${ROOT}/shots/ko-webkit-title.png` })
  await wk.click('#btnStart'); await wk.waitForTimeout(900); await wk.evaluate(() => tt.showResult()); await wk.waitForTimeout(900); await wk.screenshot({ path: `${ROOT}/shots/ko-webkit-result.png` })
  await t('WebKit 韓国語: 結果が収まり、エラーなし', async () => { const f = await fit(wk), o = await overflow(wk); expect(!f.over.length && o.sw <= o.W && !wk.errs.filter(e => !/ResizeObserver/.test(e)).length, JSON.stringify({ f, o, e: wk.errs })) })
}
await wb.close()
server.kill()
console.log(results.join('\n'))
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
