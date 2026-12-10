// Copies fixtures/results for every Test-playing nation (plus Ireland and Afghanistan) from ESPNcricinfo into
// one file per team (team-<id>.json) for the apps, plus england.json for older builds. cricinfo refuses
// Cloudflare's servers and browsers can't read it directly. Node 20+, no dependencies.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const API = 'https://hs-consumer-api.espncricinfo.com/v1/pages'
const WEB = 'https://www.espncricinfo.com'
// Keep in step with TEAMS in the apps (Teams.kt, teams.ts).
const TEAMS = [
  [1, 'England', 'england'], [2, 'Australia', 'australia'], [3, 'South Africa', 'south-africa'],
  [4, 'West Indies', 'west-indies'], [5, 'New Zealand', 'new-zealand'], [6, 'India', 'india'],
  [7, 'Pakistan', 'pakistan'], [8, 'Sri Lanka', 'sri-lanka'], [9, 'Zimbabwe', 'zimbabwe'],
  [25, 'Bangladesh', 'bangladesh'], [29, 'Ireland', 'ireland'], [40, 'Afghanistan', 'afghanistan'],
]
const out = process.argv[2] ?? 'data'

const pick = (o, keys) => Object.fromEntries(keys.filter(k => o?.[k] != null).map(k => [k, o[k]]))
const slim = m => ({
  ...pick(m, ['objectId', 'title', 'description', 'format', 'internationalClassId', 'startTime', 'startDate', 'endTime', 'endDate', 'state', 'stage', 'statusText', 'status']),
  series: pick(m.series, ['objectId', 'longName', 'name']),
  ground: m.ground ? { ...pick(m.ground, ['smallName', 'name', 'timezone']), town: pick(m.ground.town, ['name', 'timezone']), country: pick(m.ground.country, ['timezone']) } : undefined,
  teams: m.teams.map(t => ({ ...pick(t, ['score', 'scoreInfo']), team: pick(t.team, ['objectId', 'longName', 'name', 'abbreviation']) })),
})

/** True if a cricinfo team is this nation (men or women). */
const isTeam = (t, [id, name]) => t?.team?.objectId === id ||
  new RegExp(`^${name}( women)?$`, 'i').test(t?.team?.longName ?? t?.team?.name ?? '')

function collect(node, team, found) {
  if (Array.isArray(node)) { node.forEach(n => collect(n, team, found)); return }
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node.teams) && node.series && typeof node.series === 'object' && node.objectId != null && ('startTime' in node || 'startDate' in node)) {
    if (node.teams.some(t => isTeam(t, team))) {
      const prev = found.get(node.objectId)
      const len = s => String(s.statusText ?? s.status ?? '').length
      if (!prev || len(node) >= len(prev)) found.set(node.objectId, slim(node))
    }
  }
  for (const v of Object.values(node)) collect(v, team, found)
}

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-GB,en;q=0.9', Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' } })
  const text = await r.text()
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  if (url.startsWith(API)) return JSON.parse(text)
  const m = text.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
  if (!m) throw new Error('no __NEXT_DATA__')
  return JSON.parse(m[1])
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
mkdirSync(out, { recursive: true })

// "Current matches" is shared by every team, so fetch it once.
let current = null, currentStatus
try { current = await fetchJson(`${API}/matches/current?lang=en&latest=true`); currentStatus = 'ok' } catch (e) { currentStatus = e.message }

let failedTeams = 0
for (const team of TEAMS) {
  const [id, name, slug] = team
  const found = new Map(), status = { 'api current': currentStatus }
  if (current) collect(current, team, found)
  for (const [src, url] of [['web fixtures', `${WEB}/team/${slug}-${id}/match-schedule-fixtures`], ['web results', `${WEB}/team/${slug}-${id}/match-results`]]) {
    try {
      const before = found.size
      collect(await fetchJson(url), team, found)
      status[src] = `ok +${found.size - before}`
    } catch (e) { status[src] = `error ${e.message}` }
    await sleep(800) // be gentle: about 25 page loads every 15 minutes in total
  }
  console.log(name, status, found.size, 'matches')
  const file = `${out}/team-${id}.json`
  let matches = [...found.values()]
  if (!matches.length) {
    failedTeams++
    // Every source failed: keep the last good list rather than wiping it.
    try { matches = JSON.parse(readFileSync(file, 'utf8')).matches ?? [] } catch { matches = [] }
  }
  const body = JSON.stringify({ updatedAt: new Date().toISOString(), team: { id, name }, sources: status, matches })
  writeFileSync(file, body)
  if (id === 1) writeFileSync(`${out}/england.json`, body) // older app builds read this
}
writeFileSync(`${out}/teams.json`, JSON.stringify({ updatedAt: new Date().toISOString(), teams: TEAMS.map(([id, name]) => ({ id, name, file: `team-${id}.json` })) }))
if (failedTeams === TEAMS.length) process.exitCode = 1
