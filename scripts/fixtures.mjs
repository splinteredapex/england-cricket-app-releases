// Copies England fixtures/results from ESPNcricinfo into data/england.json for the web app
// (cricinfo refuses Cloudflare's servers and browsers can't read it directly). Node 20+, no dependencies.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const API = 'https://hs-consumer-api.espncricinfo.com/v1/pages'
const WEB = 'https://www.espncricinfo.com'
const SOURCES = [
  ['api current', `${API}/matches/current?lang=en&latest=true`],
  ['api team', `${API}/team/home?lang=en&teamId=1`],
  ['web fixtures', `${WEB}/team/england-1/match-schedule-fixtures`],
  ['web results', `${WEB}/team/england-1/match-results`],
]
const out = process.argv[2] ?? 'data'

const pick = (o, keys) => Object.fromEntries(keys.filter(k => o?.[k] != null).map(k => [k, o[k]]))
const slim = m => ({
  ...pick(m, ['objectId', 'title', 'description', 'format', 'internationalClassId', 'startTime', 'startDate', 'endTime', 'endDate', 'state', 'stage', 'statusText', 'status']),
  series: pick(m.series, ['objectId', 'longName', 'name']),
  ground: m.ground ? { ...pick(m.ground, ['smallName', 'name', 'timezone']), town: pick(m.ground.town, ['name', 'timezone']), country: pick(m.ground.country, ['timezone']) } : undefined,
  teams: m.teams.map(t => ({ ...pick(t, ['score', 'scoreInfo']), team: pick(t.team, ['objectId', 'longName', 'name', 'abbreviation']) })),
})

function collect(node, found) {
  if (Array.isArray(node)) { node.forEach(n => collect(n, found)); return }
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node.teams) && node.series && typeof node.series === 'object' && node.objectId != null && ('startTime' in node || 'startDate' in node)) {
    const england = node.teams.some(t => t?.team?.objectId === 1 || /^england( women)?$/i.test(t?.team?.longName ?? t?.team?.name ?? ''))
    if (england) {
      const prev = found.get(node.objectId)
      const len = s => String(s.statusText ?? s.status ?? '').length
      if (!prev || len(node) >= len(prev)) found.set(node.objectId, slim(node))
    }
  }
  for (const v of Object.values(node)) collect(v, found)
}

const found = new Map(), status = {}
await Promise.all(SOURCES.map(async ([name, url]) => {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-GB,en;q=0.9', Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' } })
    const text = await r.text()
    if (!r.ok) { status[name] = `HTTP ${r.status}`; return }
    let json
    if (url.startsWith(API)) json = JSON.parse(text)
    else {
      const m = text.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
      if (!m) { status[name] = 'no __NEXT_DATA__'; return }
      json = JSON.parse(m[1])
    }
    const before = found.size
    collect(json, found)
    status[name] = `ok +${found.size - before}`
  } catch (e) { status[name] = `error ${e.message}` }
}))
console.log(status, found.size, 'England matches')

mkdirSync(out, { recursive: true })
const file = `${out}/england.json`
let matches = [...found.values()]
if (!matches.length) {
  // Every source failed: keep the last good list rather than wiping it.
  try { matches = JSON.parse(readFileSync(file, 'utf8')).matches ?? [] } catch { matches = [] }
}
writeFileSync(file, JSON.stringify({ updatedAt: new Date().toISOString(), sources: status, matches }))
if (!found.size) process.exitCode = 1
