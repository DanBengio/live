/** Concours par tables (vote pour le meilleur studio, sans voter pour le sien) */
import { useEffect, useState } from 'react'
import { uid as makeId } from './ids'

export interface Category {
  id: string
  label: string
  emoji?: string
  question?: string
}
export interface Studio {
  table: number
  name: string
}
export interface ContestPublic {
  title: string
  tables: number
  phase: 'wait' | 'open' | 'closed'
  categories: Category[]
  studios: Studio[]
  me: { name: string; table: number; votes: Record<string, number> } | null
}
export interface Ranked {
  table: number
  name: string
  votes: number
}
export type ScreenMode = 'slide' | 'wheel' | 'stage' | 'count' | 'reveal' | 'podium'
export interface Track {
  id: string
  file: string
  name: string
  size: number
}
export interface ShowState {
  presented: number[]
  wheel: { spin: number; target: number | null; pool: number[]; at: number }
  timer: { duration: number; endsAt: number | null; left: number }
  music: { track: string | null; playing: boolean; loop: boolean; nonce: number; startAt?: number; entrance?: boolean }
  /** musique jouée à chaque studio tiré par la roue */
  entranceTracks: string[]
  tracks: Track[]
  stepMusic: Record<string, string>
  logo: string | null
  accent: string | null
  /** accroche de la slide des consignes (ex. « Si Campezo 2026 était un film… ») */
  hook: string
  hookAr: string
  /** traduction en arabe sous les textes de l'écran */
  arabic: boolean
  /** heure du serveur, pour caler le chrono */
  now: number
}
/** ce que voit l'écran projeté (sans clé) */
export interface ContestScreenData extends ShowState {
  id: string
  title: string
  tables: number
  expected: number
  phase: 'wait' | 'open' | 'closed'
  screen: { mode: ScreenMode; cat: number; step?: string }
  studios: { table: number; name: string; label: string }[]
  votersCount: number
  results: { id: string; label: string; ranking: Ranked[] }[]
}
export interface ContestAdmin extends ContestScreenData {
  voters: { uid: string; name: string; table: number; at: number }[]
  domains: string[]
}

/** même identifiant de téléphone que le reste de Live */
function myUid(): string {
  try {
    let id = localStorage.getItem('live-app-uid')
    if (!id) {
      id = makeId(20)
      localStorage.setItem('live-app-uid', id)
    }
    return id
  } catch {
    return makeId(20)
  }
}
const UID = myUid()
const C = (id: string) => `/api/contests/${encodeURIComponent(id)}`

async function call<T>(method: string, url: string, key?: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-uid': UID }
  if (key) headers['x-key'] = key
  const r = await fetch(url, { method, headers, cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(data.error ?? `${r.status}`), { status: r.status })
  return data as T
}

export const contestApi = {
  get: (id: string) => call<ContestPublic>('GET', C(id)),
  vote: (id: string, body: { table: number; name: string; votes: Record<string, number> }) => call('POST', `${C(id)}/vote`, undefined, body),
  admin: (id: string, key: string) => call<ContestAdmin>('GET', `${C(id)}/admin`, key),
  update: (id: string, key: string, body: Record<string, unknown>) => call('POST', `${C(id)}/admin`, key, body),
  screen: (id: string) => call<ContestScreenData>('GET', `${C(id)}/screen`),
  create: (body: { title: string; tables: number; expected: number }) => call<{ id: string; key: string }>('POST', '/api/contests', undefined, body),
  async upload(id: string, key: string, file: File, kind: 'track' | 'logo') {
    const r = await fetch(`${C(id)}/media`, {
      method: 'PUT',
      headers: { 'x-key': key, 'x-kind': kind, 'x-file-name': encodeURIComponent(file.name), 'content-type': 'application/octet-stream' },
      body: file,
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(data.error ?? (r.status === 413 ? 'Fichier trop lourd' : `Erreur ${r.status}`))
  },
}
export const mediaUrl = (id: string, file: string) => `${C(id)}/media/${encodeURIComponent(file)}`

/** écart entre l'horloge du serveur et celle de cet appareil */
let skew = 0
export const syncClock = (serverNow: number) => {
  skew = serverNow - Date.now()
}
export const serverNow = () => Date.now() + skew
/** temps restant du chrono, en ms */
export const timerLeft = (t: ShowState['timer']) => (t.endsAt ? Math.max(0, t.endsAt - serverNow()) : t.left)

/** Interroge régulièrement ; undefined = chargement, null = introuvable / lien invalide */
export function usePoll<T>(load: () => Promise<T>, ms: number, deps: unknown[]): [T | null | undefined, () => void] {
  const [data, setData] = useState<T | null | undefined>(undefined)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const run = async () => {
      try {
        const d = await load()
        if (!stop) setData(d)
      } catch (e) {
        const status = (e as { status?: number }).status
        if (!stop && (status === 404 || status === 403)) setData(null)
      }
      if (!stop) timer = setTimeout(run, ms)
    }
    run()
    return () => {
      stop = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return [data, () => setTick((t) => t + 1)]
}

/** sessions ouvertes sur cet appareil (pour y revenir, et prouver qu'on peut reprendre leur domaine) */
export interface KnownSession {
  id: string
  key: string
  title: string
  at: number
}
export function knownSessions(): KnownSession[] {
  try {
    return JSON.parse(localStorage.getItem('contest-sessions') ?? '[]')
  } catch {
    return []
  }
}
export function rememberSession(s: Omit<KnownSession, 'at'>) {
  try {
    const list = knownSessions().filter((x) => x.id !== s.id)
    const old = knownSessions().find((x) => x.id === s.id)
    list.unshift({ ...s, at: old?.at ?? Date.now() })
    localStorage.setItem('contest-sessions', JSON.stringify(list.slice(0, 30)))
  } catch {
    /* rien */
  }
}
