/**
 * Serveur Live : API JSON + hébergement du site construit (dossier dist/).
 * Aucune base de données externe : tout est en mémoire, sauvegardé dans <données>/db.json.
 *
 * Plusieurs espaces sur un même serveur (ex. Dan et ICF) : l'espace principal dans <données>/,
 * les autres dans <données>/espaces/<nom>/ avec leur instance.json (hosts, publicUrl, adminKey).
 * L'adresse appelée choisit l'espace ; chaque espace a ses propres données.
 *
 * Lancement :  node server/index.js [--port 3000] [--public-port 3000] [--data dossier]
 *   --public-port : port à mettre dans le QR code quand le site est servi par Vite (dev).
 *   PUBLIC_URL=https://live.mondomaine.com : adresse publique de l'espace principal.
 */
import express from 'express'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QRCodeSVG } from 'qrcode.react'
import { mountIdees } from './idees.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const PORT = Number(arg('--port', process.env.PORT || 3000))
const PUBLIC_PORT = Number(arg('--public-port', PORT))
// Dossier des données. Espace principal : ce dossier. Autres espaces : <données>/espaces/<nom>/,
// chacun avec son instance.json (dont "hosts" : les adresses qui ouvrent cet espace).
const ROOT_DATA = path.resolve(arg('--data', process.env.LIVE_DATA || path.join(__dirname, 'data')))
const DIST = path.join(__dirname, '..', 'dist')

/**
 * Un espace = des données, des réglages et des adresses à lui (ex. l'espace de Dan, l'espace ICF).
 * Un seul serveur fait tourner plusieurs espaces : il choisit selon l'adresse appelée.
 */
function createSpace(DATA_DIR) {
  // Données de CET espace

  const DATA_FILE = path.join(DATA_DIR, 'db.json')
  /**
   * Réglages propres à ce site, dans <données>/instance.json (jamais dans le dépôt) :
   *   publicUrl : adresse vue par les participants (QR code, « Rendez-vous sur… »)
   *   addinId   : identifiant du module PowerPoint de ce site (un GUID par site)
   *   addinName : nom du module dans PowerPoint
   *   adminKey  : clé pour importer des présentations venant d'un autre site
   */
  const INSTANCE = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'instance.json'), 'utf8'))
    } catch {
      return {}
    }
  })()
  const ADDIN_ID = INSTANCE.addinId || '84c365e6-a511-440e-8849-ace119baf7eb'
  const ADDIN_NAME = INSTANCE.addinName || 'Live'

  // ---------- Stockage ----------

  const empty = () => ({ presentations: {}, sessions: {}, participants: {}, answers: {}, questions: {} })
  const db = (() => {
    try {
      return { ...empty(), ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }
    } catch {
      return empty()
    }
  })()

  let saveTimer = null
  function save() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
      fs.writeFileSync(DATA_FILE, JSON.stringify(db))
    }, 500)
  }

  // ---------- Utilitaires ----------

  function lanIp() {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) return i.address
    }
    return 'localhost'
  }
  const lanUrl = `http://${lanIp()}:${PUBLIC_PORT}`
  /**
   * Adresse à mettre dans le QR code : PUBLIC_URL si défini ; sinon, derrière un nom de
   * domaine (hébergeur), l'adresse par laquelle la page a été appelée ; sinon (PC, localhost)
   * l'adresse Wi-Fi du PC.
   */
  function publicUrlFor(req) {
    const fixed = INSTANCE.publicUrl || process.env.PUBLIC_URL
    if (fixed) return fixed.replace(/\/$/, '')
    const host = req.get('x-forwarded-host') || req.get('host') || ''
    if (!host || /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|$)/.test(host)) return lanUrl
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http'
    return `${proto}://${host}`
  }

  const uidOf = (req) => String(req.get('x-uid') || '').slice(0, 64)
  const str = (v, max) => String(v ?? '').slice(0, max)
  const isAdmin = (req) => !!INSTANCE.adminKey && req.get('x-admin') === INSTANCE.adminKey
  const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

  function findSession(req, res) {
    const s = db.sessions[req.params.code]
    if (!s) res.status(404).json({ error: 'Session introuvable' })
    return s
  }
  /** Code à 6 chiffres libre : ni session existante, ni code fixe d'une présentation */
  function freeCode() {
    const used = new Set([...Object.keys(db.sessions), ...Object.values(db.presentations).map((p) => p.code)])
    for (;;) {
      const c = String(100000 + crypto.randomInt(900000))
      if (!used.has(c)) return c
    }
  }
  const newKey = () => crypto.randomBytes(12).toString('base64url')

  /** Chaque présentation a un code fixe (réutilisé à chaque atelier) et une clé pour les diapos PowerPoint */
  function ensureFixed(p) {
    if (!p.code) p.code = freeCode()
    if (!p.slideKey) p.slideKey = newKey()
    return p
  }
  if (Object.values(db.presentations).some((p) => !p.code || !p.slideKey)) {
    for (const p of Object.values(db.presentations)) ensureFixed(p)
    save()
  }

  /** Animateur = l'auteur de la session, ou une diapo PowerPoint qui présente la bonne clé */
  const isHostReq = (req, s) =>
    (!!uidOf(req) && s.hostId === uidOf(req)) || (!!s.screenKey && req.get('x-key') === s.screenKey)

  function requireHost(req, res, s) {
    if (!isHostReq(req, s)) {
      res.status(403).json({ error: 'Réservé à l’animateur' })
      return false
    }
    return true
  }


  const r = express.Router()
  // QR code en image (pour le module des anciens PowerPoint, qui ne savent pas le dessiner)
  r.get('/api/qr.svg', (req, res) => {
    const code = String(req.query.code || '')
    if (!/^\d{6}$/.test(code)) return res.status(400).end()
    // couleurs facultatives (?fg=1C1E1B&bg=F5F1EE), pour les présentations à charte graphique
    const hex = (v, d) => (/^[0-9a-f]{6}$/i.test(String(v || '')) ? `#${v}` : d)
    const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: `${publicUrlFor(req)}/join/${code}`, size: 600, level: 'M', bgColor: hex(req.query.bg, '#ffffff'), fgColor: hex(req.query.fg, '#0b1020') }))
    res.set('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))
  })
  r.get('/api/info', (req, res) => res.json({ name: 'node', publicUrl: publicUrlFor(req), pollMs: 1000, addinId: ADDIN_ID }))

  // ---------- Module PowerPoint de ce site (manifeste et installateurs fabriqués à la demande) ----------
  const xmlEsc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  r.get('/addin/manifest.xml', (req, res) => {
    const o = xmlEsc(publicUrlFor(req))
    const id = xmlEsc(ADDIN_ID)
    const name = xmlEsc(ADDIN_NAME)
    res
      .set('Cache-Control', 'no-store')
      .type('application/xml')
      .send(
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          `<!-- Module PowerPoint « ${name} » : affiche une activité Live dans une diapo -->`,
          '<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1"',
          '           xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
          '           xsi:type="ContentApp">',
          `  <Id>${id}</Id>`,
          '  <Version>1.0.0.0</Version>',
          '  <ProviderName>Live</ProviderName>',
          '  <DefaultLocale>fr-FR</DefaultLocale>',
          `  <DisplayName DefaultValue="${name}" />`,
          '  <Description DefaultValue="Sondages, nuages de mots et quiz en direct dans vos diapos." />',
          `  <IconUrl DefaultValue="${o}/addin/icon-32.png" />`,
          `  <HighResolutionIconUrl DefaultValue="${o}/addin/icon-64.png" />`,
          `  <SupportUrl DefaultValue="${o}/" />`,
          '  <AppDomains>',
          `    <AppDomain>${o}</AppDomain>`,
          '  </AppDomains>',
          '  <Hosts>',
          '    <Host Name="Presentation" />',
          '  </Hosts>',
          '  <DefaultSettings>',
          `    <SourceLocation DefaultValue="${o}/addin/" />`,
          '    <RequestedWidth>800</RequestedWidth>',
          '    <RequestedHeight>450</RequestedHeight>',
          '  </DefaultSettings>',
          '  <Permissions>ReadWriteDocument</Permissions>',
          '  <AllowSnapshot>true</AllowSnapshot>',
          '</OfficeApp>',
          '',
        ].join('\n'),
      )
  })
  // Installateurs Windows : un dossier et une clé de registre par module (deux sites = deux modules)
  const BS = '\\'
  // 16.0 = Office 2016, 2019, 2021, 365 ; 15.0 = Office 2013 (même module, clé différente)
  const regKeys = ['16.0', '15.0'].map((v) => ['HKCU', 'Software', 'Microsoft', 'Office', v, 'WEF', 'Developer'].join(BS))
  const addinDir = ['%LOCALAPPDATA%', 'LiveAddin', ADDIN_ID].join(BS)
  const bat = (lines) => lines.join('\r\n') + '\r\n'
  r.get('/addin/installer-module-live.bat', (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .type('application/x-msdownload')
      .send(
        bat([
          '@echo off',
          `rem Installe le module PowerPoint "${ADDIN_NAME}" pour cet utilisateur Windows (une seule fois par PC).`,
          `set "DIR=${addinDir}"`,
          'if not exist "%DIR%" mkdir "%DIR%"',
          `del "%DIR%${BS}manifest.xml" 2>nul`,
          `curl -fsSL "${publicUrlFor(req)}/addin/manifest.xml" -o "%DIR%${BS}manifest.xml" 2>nul`,
          // Windows ancien sans curl : PowerShell (TLS 1.2 forcé pour les vieux .NET)
          'if errorlevel 1 (',
          `  powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol=3072; (New-Object Net.WebClient).DownloadFile('${publicUrlFor(req)}/addin/manifest.xml', '%DIR%${BS}manifest.xml')"`,
          ')',
          `if not exist "%DIR%${BS}manifest.xml" (`,
          '  echo Telechargement impossible : verifiez la connexion internet.',
          '  pause',
          '  exit /b 1',
          ')',
          ...regKeys.map((k) => `reg add "${k}" /v "${ADDIN_ID}" /t REG_SZ /d "%DIR%${BS}manifest.xml" /f >nul`),
          'echo.',
          `echo Module ${ADDIN_NAME} installe.`,
          "echo Fermez PowerPoint s'il est ouvert, puis rouvrez-le :",
          `echo Insertion, Complements, Mes complements, ${ADDIN_NAME}.`,
          'echo.',
          'pause',
        ]),
      )
  })
  r.get('/addin/desinstaller-module-live.bat', (_req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .type('application/x-msdownload')
      .send(
        bat([
          '@echo off',
          `rem Retire le module PowerPoint "${ADDIN_NAME}".`,
          ...regKeys.map((k) => `reg delete "${k}" /v "${ADDIN_ID}" /f >nul 2>nul`),
          `rmdir /s /q "${addinDir}" 2>nul`,
          `echo Module ${ADDIN_NAME} retire. Fermez et rouvrez PowerPoint.`,
          'pause',
        ]),
      )
  })

  // Présentations (privées à leur auteur)
  r.get('/api/presentations', (req, res) => {
    const uid = uidOf(req)
    res.json(
      Object.values(db.presentations)
        .filter((p) => p.ownerId === uid)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    )
  })
  r.get('/api/presentations/:id', (req, res) => {
    const p = db.presentations[req.params.id]
    if (!p || (p.ownerId !== uidOf(req) && !isAdmin(req))) return res.status(404).json({ error: 'Présentation introuvable' })
    res.json(p)
  })
  r.put('/api/presentations/:id', (req, res) => {
    const p = req.body
    const uid = uidOf(req)
    const existing = db.presentations[req.params.id]
    // la clé d'administration de l'espace peut corriger une présentation existante (sans en changer le propriétaire)
    if (p && existing && isAdmin(req)) p.ownerId = existing.ownerId
    else if (!p || p.id !== req.params.id || !uid || p.ownerId !== uid || (existing && existing.ownerId !== uid)) {
      return res.status(403).json({ error: 'Refusé' })
    }
    db.presentations[p.id] = ensureFixed({
      ...p,
      title: str(p.title, 120),
      items: Array.isArray(p.items) ? p.items : [],
      // code fixe, clé et remise à zéro : jamais imposés par le navigateur
      code: existing?.code,
      slideKey: existing?.slideKey,
      resetAt: existing?.resetAt ?? 0,
      deck: existing?.deck,
      coachKey: existing?.coachKey,
      coach: existing?.coach,
      teamKey: existing?.teamKey,
      teamSlug: existing?.teamSlug,
      teamOf: existing?.teamOf,
      codeAt: existing?.codeAt,
      history: existing?.history,
      placements: p.placements && typeof p.placements === 'object' ? p.placements : existing?.placements,
      theme: 'theme' in p ? p.theme : existing?.theme,
    })
    save()
    res.json(db.presentations[p.id])
  })

  // Fichier PowerPoint de l'animateur, gardé sur le serveur pour pouvoir le retélécharger
  // complet (avec les diapos Live) à tout moment, depuis n'importe quel ordinateur.
  const DECKS = path.join(DATA_DIR, 'decks')
  const deckFile = (id) => path.join(DECKS, `${id.replace(/[^\w-]/g, '')}.pptx`)
  const ownPres = (req, res) => {
    const p = db.presentations[req.params.id]
    if (!p || p.ownerId !== uidOf(req)) {
      res.status(404).json({ error: 'Présentation introuvable' })
      return null
    }
    return p
  }
  r.put('/api/presentations/:id/deck', express.raw({ type: '*/*', limit: '80mb' }), (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    const buf = req.body
    // un .pptx est une archive zip : « PK » en tête
    if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      return res.status(400).json({ error: 'Ce fichier n’est pas un PowerPoint (.pptx)' })
    }
    fs.mkdirSync(DECKS, { recursive: true })
    fs.writeFileSync(deckFile(p.id), buf)
    p.deck = { name: str(req.get('x-file-name') ? decodeURIComponent(req.get('x-file-name')) : 'presentation.pptx', 200), size: buf.length, at: Date.now() }
    p.placements = {} // nouveau fichier : les questions sont à replacer
    save()
    res.json(p)
  })
  r.get('/api/presentations/:id/deck', (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    if (!p.deck || !fs.existsSync(deckFile(p.id))) return res.status(404).json({ error: 'Aucun fichier PowerPoint' })
    res.set('Cache-Control', 'no-store')
    res.type('application/vnd.openxmlformats-officedocument.presentationml.presentation').send(fs.readFileSync(deckFile(p.id)))
  })
  r.delete('/api/presentations/:id/deck', (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    fs.rmSync(deckFile(p.id), { force: true })
    delete p.deck
    p.placements = {}
    save()
    res.json(p)
  })

  // ---------- Lien coach ----------
  // Un lien secret par présentation (/coach/<id>?k=<coachKey>), sans compte : le coach y télécharge
  // sa présentation complète et, avant chaque conférence, prend un nouveau code (salle vide,
  // résultats de chaque conférence gardés à part sous l'ancien code).
  const coachPres = (req, res) => {
    const p = db.presentations[req.params.id]
    if (!p || !p.coachKey || req.get('x-key') !== p.coachKey) {
      res.status(404).json({ error: 'Lien invalide' })
      return null
    }
    return p
  }
  const coachView = (p) => ({
    id: p.id,
    title: p.title,
    coach: p.coach ?? '',
    teamOf: p.teamOf,
    items: p.items,
    code: p.code,
    slideKey: p.slideKey,
    deck: p.deck,
    placements: p.placements ?? {},
    codeAt: p.codeAt ?? p.createdAt,
    history: p.history ?? [],
    // les autres conférences du même coach (même clé) : il choisit laquelle préparer
    courses: Object.values(db.presentations)
      .filter((x) => x.coachKey && x.coachKey === p.coachKey)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((x) => ({ id: x.id, title: db.presentations[x.teamOf]?.title ?? x.title })),
  })
  r.post('/api/presentations/:id/coach', (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    if (!p.coachKey) p.coachKey = newKey() + newKey()
    if (typeof req.body?.coach === 'string') p.coach = str(req.body.coach, 40).trim()
    save()
    res.json({ coachKey: p.coachKey, coach: p.coach ?? '' })
  })
  r.get('/api/coach/:id', (req, res) => {
    const p = coachPres(req, res)
    if (p) res.json(coachView(p))
  })
  r.get('/api/coach/:id/deck', (req, res) => {
    const p = coachPres(req, res)
    if (!p) return
    if (!p.deck || !fs.existsSync(deckFile(p.id))) return res.status(404).json({ error: 'Aucun fichier PowerPoint' })
    res.set('Cache-Control', 'no-store')
    res.type('application/vnd.openxmlformats-officedocument.presentationml.presentation').send(fs.readFileSync(deckFile(p.id)))
  })
  r.post('/api/coach/:id/new-code', (req, res) => {
    const p = coachPres(req, res)
    if (!p) return
    ;(p.history ??= []).push({ code: p.code, from: p.codeAt ?? p.createdAt, to: Date.now() })
    p.code = freeCode()
    p.slideKey = newKey() // les fichiers des conférences précédentes ne pilotent plus rien
    p.codeAt = Date.now()
    p.resetAt = 0
    save()
    res.json(coachView(p))
  })

  // ---------- Lien d'équipe ----------
  // Un seul lien pour tous les coachs d'une présentation (/equipe/<id>?k=<teamKey>). Chaque coach tape
  // son nom : il reçoit sa propre copie (questions, PowerPoint, emplacements, charte), avec son code
  // et sa page coach. En retapant le même nom, il retrouve sa copie et ses conférences.
  const newId = () => {
    let id
    do id = crypto.randomBytes(8).toString('base64url').replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase()
    while (!id || db.presentations[id])
    return id
  }
  const sameName = (s) =>
    String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const teamPres = (req, res) => {
    const p = db.presentations[req.params.id]
    if (!p || !p.teamKey || req.get('x-key') !== p.teamKey) {
      res.status(404).json({ error: 'Lien invalide' })
      return null
    }
    return p
  }
  r.post('/api/presentations/:id/team', (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    if (!p.teamKey) p.teamKey = newKey() + newKey()
    // adresse courte facultative : https://<site>/<slug> mène au lien commun
    if (typeof req.body?.slug === 'string') {
      const slug = req.body.slug.trim().toLowerCase()
      const reserved = ['api', 'addin', 'assets', 'presentations', 'historique', 'edit', 'host', 'screen', 'ppt', 'powerpoint', 'coach', 'equipe', 'adopter', 'join', 'p']
      if (slug && (!/^[a-z0-9][a-z0-9-]{2,59}$/.test(slug) || reserved.includes(slug))) return res.status(400).json({ error: 'Adresse courte invalide' })
      if (slug && Object.values(db.presentations).some((x) => x.id !== p.id && x.teamSlug === slug)) return res.status(409).json({ error: 'Adresse courte déjà prise' })
      p.teamSlug = slug || undefined
    }
    save()
    res.json({ teamKey: p.teamKey, teamSlug: p.teamSlug })
  })
  // l'adresse courte d'un lien commun (ex. /mieux-se-connaitre)
  r.get('/:slug', (req, res, next) => {
    const p = Object.values(db.presentations).find((x) => x.teamSlug && x.teamKey && x.teamSlug === req.params.slug.toLowerCase())
    if (!p) return next()
    res.redirect(302, `/equipe/${p.id}?k=${encodeURIComponent(p.teamKey)}`)
  })
  r.get('/api/team/:id', (req, res) => {
    const p = teamPres(req, res)
    if (p) res.json({ title: p.title })
  })
  r.post('/api/team/:id/join', (req, res) => {
    const p = teamPres(req, res)
    if (!p) return
    const name = str(req.body?.name, 60).replace(/\s+/g, ' ').trim()
    if (sameName(name).length < 3 || !/\s/.test(sameName(name))) return res.status(400).json({ error: 'Écrivez votre prénom et votre nom.' })
    const copy = coachCopy(p, name)
    res.json({ id: copy.id, coachKey: copy.coachKey, coach: copy.coach })
  })
  // Côté animateur : créer le lien d'un coach (sa copie) et lister les coachs d'une présentation
  r.get('/api/presentations/:id/coaches', (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    res.json(
      Object.values(db.presentations)
        .filter((x) => x.teamOf === p.id)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((x) => ({ id: x.id, coach: x.coach, coachKey: x.coachKey, code: x.code })),
    )
  })
  r.post('/api/presentations/:id/coaches', (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    const name = str(req.body?.name, 60).replace(/\s+/g, ' ').trim()
    if (sameName(name).length < 2) return res.status(400).json({ error: 'Écrivez le nom du coach.' })
    const copy = coachCopy(p, name)
    res.json({ id: copy.id, coach: copy.coach, coachKey: copy.coachKey, code: copy.code })
  })
  // la copie d'un coach (même nom, accents et majuscules ignorés = même copie)
  function coachCopy(p, name) {
    let copy = Object.values(db.presentations).find((x) => x.teamOf === p.id && sameName(x.coach) === sameName(name))
    if (!copy) {
      const id = newId()
      const now = Date.now()
      // le coach a déjà une page pour une autre conférence de cet animateur : même clé, donc même lien,
      // et il choisit la conférence sur sa page (s'il en a plusieurs : celle où il a fait le plus de conférences)
      const twin = Object.values(db.presentations)
        .filter((x) => x.id !== p.id && x.ownerId === p.ownerId && x.coachKey && x.coach && sameName(x.coach) === sameName(name))
        .map((x) => ({ x, n: roomsOf(x).length }))
        .sort((a, b) => b.n - a.n)[0]?.x
      copy = ensureFixed({
        id,
        ownerId: p.ownerId, // l'animateur la voit dans « Mes présentations » et son historique
        title: str(`${p.title} · ${name}`, 120),
        items: structuredClone(p.items),
        placements: structuredClone(p.placements ?? {}),
        theme: p.theme,
        coach: name,
        coachKey: twin?.coachKey ?? newKey() + newKey(),
        teamOf: p.id,
        createdAt: now,
        updatedAt: now,
        codeAt: now,
        resetAt: 0,
      })
      if (p.deck && fs.existsSync(deckFile(p.id))) {
        fs.copyFileSync(deckFile(p.id), deckFile(id))
        copy.deck = { ...p.deck }
      }
      db.presentations[id] = copy
      save()
    }
    return copy
  }

  // ---------- Historique des conférences ----------
  // Toutes les salles d'une présentation : code actuel, anciens codes (« Nouvelle conférence »)
  // et archives « code~date » (salle repartie à zéro).
  function roomsOf(p) {
    const codes = new Set([p.code, ...(p.history ?? []).map((h) => h.code)])
    return Object.keys(db.sessions).filter((k) => codes.has(k.split('~')[0]) && (!db.sessions[k].presId || db.sessions[k].presId === p.id))
  }
  function roomSummary(k) {
    const s = db.sessions[k]
    const people = Object.values(db.participants[k] ?? {})
    const answers = Object.values(db.answers[k] ?? {})
    const times = people.map((x) => x.joinedAt).concat(answers.map((a) => a.at)).filter(Boolean)
    return {
      room: k,
      code: k.split('~')[0],
      start: times.length ? Math.min(...times) : s.createdAt,
      end: times.length ? Math.max(...times) : s.createdAt,
      participants: people.length,
      answers: answers.length,
      played: new Set(answers.map((a) => a.itemId)).size,
      total: (s.items ?? []).length,
    }
  }
  // Droits : la clé d'administration de l'espace (tout l'espace), le propriétaire (ses présentations),
  // ou un lien coach (sa présentation).
  r.get('/api/history', (req, res) => {
    const admin = !!INSTANCE.adminKey && req.get('x-admin') === INSTANCE.adminKey
    const uid = uidOf(req)
    const coachId = String(req.query.coach || '')
    const key = req.get('x-key')
    const visible = Object.values(db.presentations).filter((p) =>
      admin ? true : coachId ? p.id === coachId && !!p.coachKey && key === p.coachKey : !!uid && p.ownerId === uid,
    )
    if (!admin && coachId && !visible.length) return res.status(404).json({ error: 'Lien invalide' })
    res.set('Cache-Control', 'no-store').json(
      visible
        .map((p) => ({
          id: p.id,
          title: p.title,
          coach: p.coach ?? '',
          conferences: roomsOf(p)
            .map(roomSummary)
            .sort((a, b) => b.start - a.start),
        }))
        .sort((a, b) => (b.conferences[0]?.start ?? 0) - (a.conferences[0]?.start ?? 0)),
    )
  })

  // ---------- Déménagement d'une présentation vers un autre site (ex. du site de Dan vers celui d'ICF) ----------
  // Export : la présentation complète (clés comprises), son fichier PowerPoint et toutes ses salles
  // (code actuel, anciens codes, archives « code~date »), avec participants, réponses et questions.
  r.get('/api/export/:id', (req, res) => {
    const p = db.presentations[req.params.id]
    const uid = uidOf(req)
    const key = req.get('x-key')
    if (!p || !((uid && p.ownerId === uid) || (key && key === p.coachKey))) return res.status(404).json({ error: 'Présentation introuvable' })
    const codes = new Set([p.code, ...(p.history ?? []).map((h) => h.code)])
    const rooms = {}
    for (const k of Object.keys(db.sessions)) {
      if (!codes.has(k.split('~')[0])) continue
      if (db.sessions[k].presId && db.sessions[k].presId !== p.id) continue
      rooms[k] = { session: db.sessions[k], participants: db.participants[k] ?? {}, answers: db.answers[k] ?? {}, questions: db.questions[k] ?? {} }
    }
    const deck = p.deck && fs.existsSync(deckFile(p.id)) ? fs.readFileSync(deckFile(p.id)).toString('base64') : null
    res.set('Cache-Control', 'no-store').json({ presentation: p, deck, rooms })
  })
  // Import : réservé à l'administrateur du site (clé adminKey de instance.json)
  r.post('/api/import', express.json({ limit: '120mb' }), (req, res) => {
    if (!INSTANCE.adminKey || req.get('x-admin') !== INSTANCE.adminKey) return res.status(403).json({ error: 'Refusé' })
    const { presentation: p, deck, rooms } = req.body ?? {}
    if (!p?.id || !p.code) return res.status(400).json({ error: 'Présentation invalide' })
    if (db.presentations[p.id]) return res.status(409).json({ error: 'Présentation déjà présente' })
    const clash = Object.keys(rooms ?? {}).filter((k) => db.sessions[k]).concat(Object.values(db.presentations).some((x) => x.code === p.code) ? [p.code] : [])
    if (clash.length) return res.status(409).json({ error: `Codes déjà utilisés : ${clash.join(', ')}` })
    db.presentations[p.id] = p
    for (const [k, r] of Object.entries(rooms ?? {})) {
      db.sessions[k] = r.session
      db.participants[k] = r.participants ?? {}
      db.answers[k] = r.answers ?? {}
      db.questions[k] = r.questions ?? {}
    }
    if (deck) {
      fs.mkdirSync(DECKS, { recursive: true })
      fs.writeFileSync(deckFile(p.id), Buffer.from(deck, 'base64'))
    }
    save()
    res.json({ ok: true, id: p.id, code: p.code, rooms: Object.keys(rooms ?? {}).length })
  })

  // Dupliquer : mêmes questions, même fichier PowerPoint et mêmes emplacements, nouveau code
  // (par exemple pour deux conférences en parallèle)
  r.post('/api/presentations/:id/duplicate', (req, res) => {
    const p = ownPres(req, res)
    if (!p) return
    let id
    do id = crypto.randomBytes(8).toString('base64url').replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase()
    while (!id || db.presentations[id])
    const now = Date.now()
    const copy = ensureFixed({
      id,
      ownerId: p.ownerId,
      title: str(`${p.title} (copie)`, 120),
      items: structuredClone(p.items),
      placements: structuredClone(p.placements ?? {}),
      createdAt: now,
      updatedAt: now,
      resetAt: 0,
    })
    if (p.deck && fs.existsSync(deckFile(p.id))) {
      fs.copyFileSync(deckFile(p.id), deckFile(id))
      copy.deck = { ...p.deck }
    }
    db.presentations[id] = copy
    save()
    res.json(copy)
  })
  r.delete('/api/presentations/:id', (req, res) => {
    const existing = db.presentations[req.params.id]
    if (existing && existing.ownerId !== uidOf(req)) return res.status(403).json({ error: 'Refusé' })
    if (existing) fs.rmSync(deckFile(existing.id), { force: true })
    delete db.presentations[req.params.id]
    save()
    res.json({ ok: true })
  })

  // Session en direct d'une présentation, sur son code fixe.
  // Appelée par le bouton Lancer (auteur) et par chaque diapo PowerPoint (clé).
  // Repart à zéro si la session précédente est terminée, date de plus de 12 h, ou après « Remettre à zéro ».
  const SESSION_MAX_AGE = 12 * 3600 * 1000
  r.post('/api/live/:code', (req, res) => {
    const pres = Object.values(db.presentations).find((p) => p.code === req.params.code)
    const uid = uidOf(req)
    if (!pres || !((uid && pres.ownerId === uid) || req.get('x-key') === pres.slideKey)) {
      return res.status(404).json({ error: 'Présentation introuvable' })
    }
    const code = pres.code
    let s = db.sessions[code]
    const viaSlide = req.get('x-key') === pres.slideKey
    // une diapo peut rouvrir une session « terminée » (retour en arrière après la diapo de fin) ;
    // le bouton Lancer du site, lui, repart à zéro
    const stale =
      !s ||
      Date.now() - s.createdAt > SESSION_MAX_AGE ||
      (pres.resetAt ?? 0) > s.createdAt ||
      (s.status === 'ended' && !viaSlide)
    if (s && stale) {
      // on garde l'ancien atelier de côté (pour un futur export) sous un autre nom
      const old = `${code}~${s.createdAt}`
      for (const t of ['sessions', 'participants', 'answers', 'questions']) {
        if (db[t][code]) db[t][old] = db[t][code]
        delete db[t][code]
      }
      // la fiche archivée porte son nom d'archive, pour retrouver ses participants et réponses
      if (db.sessions[old]) db.sessions[old] = { ...db.sessions[old], code: old }
      s = null
    }
    if (!s) {
      s = db.sessions[code] = {
        code,
        hostId: pres.ownerId,
        presId: pres.id,
        title: pres.title,
        items: pres.items,
        status: 'lobby',
        currentIndex: -1,
        phase: 'question',
        questionStartedAt: null,
        timerEndsAt: null,
        scoredItems: [],
        createdAt: Date.now(),
      }
      db.participants[code] = {}
      db.answers[code] = {}
      db.questions[code] = {}
    }
    // toujours les dernières questions de la présentation (les réponses sont rangées par activité)
    Object.assign(s, { title: pres.title, items: pres.items, hostId: pres.ownerId, screenKey: pres.slideKey, theme: pres.theme })
    save()
    res.json({ code })
  })
  // Lien « adopter » : la clé des diapos permet de ranger la présentation dans ce navigateur
  r.post('/api/presentations/:id/adopt', (req, res) => {
    const p = db.presentations[req.params.id]
    const uid = uidOf(req)
    if (!p || !uid || !req.get('x-key') || ![p.slideKey, p.coachKey].includes(req.get('x-key'))) return res.status(404).json({ error: 'Présentation introuvable' })
    // les copies des coachs (lien commun) suivent leur présentation d'origine
    for (const x of [p, ...Object.values(db.presentations).filter((c) => c.teamOf === p.id)]) {
      x.ownerId = uid
      if (db.sessions[x.code]) db.sessions[x.code].hostId = uid
    }
    save()
    res.json({ ok: true })
  })
  r.post('/api/presentations/:id/reset', (req, res) => {
    const p = db.presentations[req.params.id]
    if (!p || p.ownerId !== uidOf(req)) return res.status(404).json({ error: 'Présentation introuvable' })
    p.resetAt = Date.now()
    save()
    res.json({ ok: true })
  })

  // Sessions
  r.post('/api/sessions', (req, res) => {
    const s = req.body
    const uid = uidOf(req)
    if (!s || !uid || s.hostId !== uid || !/^\d{6}$/.test(String(s.code))) return res.status(403).json({ error: 'Refusé' })
    if (db.sessions[s.code]) return res.status(409).json({ error: 'Code déjà utilisé' })
    db.sessions[s.code] = s
    db.participants[s.code] = {}
    db.answers[s.code] = {}
    db.questions[s.code] = {}
    save()
    res.json({ ok: true })
  })
  r.get('/api/sessions/:code', (req, res) => {
    const s = findSession(req, res)
    if (!s) return
    const { screenKey, ...visible } = s
    res.json(visible)
  })
  r.patch('/api/sessions/:code', (req, res) => {
    const s = findSession(req, res)
    if (!s || !requireHost(req, res, s)) return
    Object.assign(s, req.body, { code: s.code, hostId: s.hostId, screenKey: s.screenKey })
    save()
    res.json({ ok: true })
  })

  // Participants
  r.post('/api/sessions/:code/join', (req, res) => {
    const s = findSession(req, res)
    if (!s) return
    const uid = uidOf(req)
    const p = req.body
    if (!p || !uid || p.id !== uid) return res.status(403).json({ error: 'Refusé' })
    if (s.status === 'ended') return res.status(410).json({ error: 'Session terminée' })
    const all = (db.participants[s.code] ??= {})
    const name = str(p.name, 30).trim() || 'Anonyme'
    all[uid] = all[uid] ? { ...all[uid], name } : { id: uid, name, score: 0, rank: null, joinedAt: Date.now() }
    save()
    res.json(all[uid])
  })
  r.get('/api/sessions/:code/participants', (req, res) => {
    const s = findSession(req, res)
    if (s) res.json(Object.values(db.participants[req.params.code] ?? {}).sort((a, b) => a.joinedAt - b.joinedAt))
  })
  r.get('/api/sessions/:code/participants/:pid', (req, res) => {
    const s = findSession(req, res)
    if (!s) return
    const p = db.participants[req.params.code]?.[req.params.pid]
    if (!p) return res.status(404).json({ error: 'Participant introuvable' })
    res.json(p)
  })
  r.post('/api/sessions/:code/scores', (req, res) => {
    const s = findSession(req, res)
    if (!s || !requireHost(req, res, s)) return
    const all = db.participants[s.code] ?? {}
    for (const u of Array.isArray(req.body) ? req.body : []) {
      if (all[u.pid]) Object.assign(all[u.pid], { score: num(u.score), rank: u.rank == null ? null : num(u.rank) })
    }
    save()
    res.json({ ok: true })
  })

  // Réponses : une seule par participant et par activité, la première gagne
  r.post('/api/sessions/:code/answers', (req, res) => {
    const s = findSession(req, res)
    if (!s) return
    const uid = uidOf(req)
    const a = req.body
    if (!a || !uid || a.pid !== uid || !a.itemId || !Array.isArray(a.value)) return res.status(403).json({ error: 'Refusé' })
    const store = (db.answers[s.code] ??= {})
    const key = `${a.itemId}_${uid}`
    // Sondage et nuage de mots : on peut changer d'avis tant que l'activité est à l'écran.
    // Quiz : la première réponse compte (les points dépendent de la vitesse).
    const item = s.items?.find((i) => i.id === a.itemId)
    const current = s.status === 'active' && s.items?.[s.currentIndex]?.id === a.itemId
    const changeable = current && (item?.type === 'poll' || item?.type === 'wordcloud')
    if (store[key] && !changeable) return res.status(409).json({ error: 'Déjà répondu' })
    if (item?.type === 'poll' && item.multiple && item.maxChoices > 0 && a.value.length > item.maxChoices) {
      return res.status(400).json({ error: `${item.maxChoices} choix au maximum` })
    }
    store[key] = {
      id: key,
      pid: uid,
      name: str(a.name, 30),
      itemId: str(a.itemId, 40),
      value: a.value.slice(0, 10).map((v) => (typeof v === 'number' ? v : str(v, 30))),
      at: Date.now(),
      elapsedMs: Math.max(0, num(a.elapsedMs)),
    }
    save()
    res.json({ ok: true })
  })
  r.get('/api/sessions/:code/answers', (req, res) => {
    const s = findSession(req, res)
    if (!s) return
    const item = String(req.query.item || '')
    res.json(
      Object.values(db.answers[req.params.code] ?? {})
        .filter((a) => a.itemId === item)
        .sort((a, b) => a.at - b.at),
    )
  })

  // Questions du public
  const sortQuestions = (list) => list.sort((a, b) => b.votes - a.votes || a.at - b.at)
  r.post('/api/sessions/:code/questions', (req, res) => {
    const s = findSession(req, res)
    if (!s) return
    const uid = uidOf(req)
    const q = req.body
    const text = str(q?.text, 280).trim()
    if (!q || !uid || q.pid !== uid || !text || !q.id) return res.status(403).json({ error: 'Refusé' })
    const store = (db.questions[s.code] ??= {})
    store[q.id] = { id: str(q.id, 40), pid: uid, name: str(q.name, 30), text, votes: 0, voters: [], answered: false, hidden: false, at: Date.now() }
    save()
    res.json({ ok: true })
  })
  r.post('/api/sessions/:code/questions/:qid/vote', (req, res) => {
    const s = findSession(req, res)
    if (!s) return
    const uid = uidOf(req)
    const q = db.questions[s.code]?.[req.params.qid]
    if (!q || !uid) return res.status(404).json({ error: 'Question introuvable' })
    q.voters = q.voters.includes(uid) ? q.voters.filter((v) => v !== uid) : [...q.voters, uid]
    q.votes = q.voters.length
    save()
    res.json({ ok: true })
  })
  r.patch('/api/sessions/:code/questions/:qid', (req, res) => {
    const s = findSession(req, res)
    if (!s || !requireHost(req, res, s)) return
    const q = db.questions[s.code]?.[req.params.qid]
    if (!q) return res.status(404).json({ error: 'Question introuvable' })
    if (typeof req.body.answered === 'boolean') q.answered = req.body.answered
    if (typeof req.body.hidden === 'boolean') q.hidden = req.body.hidden
    save()
    res.json({ ok: true })
  })
  r.get('/api/sessions/:code/questions', (req, res) => {
    const s = findSession(req, res)
    if (s) res.json(sortQuestions(Object.values(db.questions[req.params.code] ?? {})))
  })

  // ---------- Concours par tables (ex. Nejmatou Lakoum) ----------
  // Chaque table = un studio. Le QR code de la table donne le studio ; on ne peut pas voter pour le sien.
  // Un vote par téléphone (x-uid), définitif. L'animateur pilote avec la clé du concours (x-key).
  db.contests ??= {}
  // l'ordre des étapes sur les téléphones (et des révélations)
  const CATEGORIES = [
    { id: 'scenario', label: 'Meilleur scénario', emoji: '📜', question: 'Quel studio a écrit le meilleur scénario ?' },
    { id: 'ambiance', label: 'Meilleure ambiance', emoji: '🎉', question: 'Quel studio a mis la meilleure ambiance ?' },
    { id: 'affiche', label: 'Meilleure affiche', emoji: '🎨', question: 'Quel studio a fait la meilleure affiche ?' },
  ]
  // les votes déjà créés suivent toujours l'ordre et les textes ci-dessus
  for (const c of Object.values(db.contests)) c.categories = CATEGORIES
  const nameKey = (n) => String(n).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const studioName = (c, t) => (c.studios[t] || '').trim() || `Studio ${t}`
  function contestResults(c) {
    return c.categories.map((cat) => {
      const counts = {}
      for (let t = 1; t <= c.tables; t++) counts[t] = 0
      for (const v of Object.values(c.voters)) if (counts[v.votes[cat.id]] !== undefined) counts[v.votes[cat.id]]++
      const ranking = Object.entries(counts)
        .map(([t, n]) => ({ table: Number(t), name: studioName(c, t), votes: n }))
        .sort((a, b) => b.votes - a.votes || a.table - b.table)
      return { id: cat.id, label: cat.label, ranking }
    })
  }
  function contestOf(req, res, needKey) {
    const c = db.contests[req.params.id]
    if (!c) {
      res.status(404).json({ error: 'Vote introuvable' })
      return null
    }
    if (needKey && req.get('x-key') !== c.key) {
      res.status(403).json({ error: 'Lien invalide' })
      return null
    }
    return c
  }
  // ----- le spectacle : diapos, roue des avant-premières, chrono, musique -----
  const newShow = () => ({ presented: [], wheel: { spin: 0, target: null, pool: [], at: 0 }, timer: { duration: 180000, endsAt: null, left: 180000 } })
  for (const c of Object.values(db.contests)) {
    c.show ??= newShow()
    c.tracks ??= []
    c.stepMusic ??= {}
    c.music ??= { track: null, playing: false, loop: false, nonce: 0 }
  }
  const SCREEN_MODES = ['slide', 'wheel', 'stage', 'count', 'reveal', 'podium']
  const MEDIA = path.join(DATA_DIR, 'contest-media')
  const mediaFile = (c, name) => path.join(MEDIA, c.id.replace(/[^\w-]/g, ''), name.replace(/[^\w.-]/g, ''))
  const studiosOf = (c) => Array.from({ length: c.tables }, (_, i) => ({ table: i + 1, name: studioName(c, i + 1) }))
  // musiques d'entrée des studios : elles alternent d'un studio à l'autre
  const entranceOf = (c) => (c.entranceTracks ?? (c.entranceTrack ? [c.entranceTrack] : [])).filter((id) => c.tracks.some((x) => x.id === id))
  const showOf = (c) => ({
    presented: c.show.presented,
    wheel: c.show.wheel,
    timer: c.show.timer,
    music: c.music,
    tracks: c.tracks,
    stepMusic: c.stepMusic,
    entranceTracks: entranceOf(c),
    logo: c.logo ? `/api/contests/${c.id}/media/${c.logo.file}?v=${c.logo.at}` : null,
    accent: c.accent ?? null,
    hook: c.hook ?? '',
    hookAr: c.hookAr ?? '',
    arabic: !!c.arabic,
    now: Date.now(),
  })
  // l'écran projeté sans clé : les résultats n'y apparaissent qu'au moment de leur révélation
  r.get('/api/contests/:id/screen', (req, res) => {
    const c = contestOf(req, res, false)
    if (!c) return
    const all = contestResults(c)
    const results = all.map((x, i) =>
      c.screen.mode === 'podium' || (c.screen.mode === 'reveal' && c.screen.cat === i) ? x : { id: x.id, label: x.label, ranking: [] },
    )
    res.json({
      id: c.id,
      title: c.title,
      tables: c.tables,
      expected: c.expected,
      phase: c.phase,
      screen: c.screen,
      studios: studiosOf(c).map((s) => ({ ...s, label: s.name })),
      votersCount: Object.keys(c.voters).length,
      results,
      ...showOf(c),
    })
  })
  // musiques et logo : envoyés depuis la télécommande, lus par l'écran (lecteur audio = pas d'en-tête possible)
  r.put('/api/contests/:id/media', express.raw({ type: '*/*', limit: '60mb' }), (req, res) => {
    const c = contestOf(req, res, true)
    if (!c) return
    const buf = req.body
    if (!Buffer.isBuffer(buf) || buf.length < 16) return res.status(400).json({ error: 'Fichier vide' })
    const name = str(req.get('x-file-name') ? decodeURIComponent(req.get('x-file-name')) : 'fichier', 120)
    const ext = (name.match(/\.([a-z0-9]{2,4})$/i)?.[1] ?? '').toLowerCase()
    const kind = req.get('x-kind') === 'logo' ? 'logo' : 'track'
    const okExt = kind === 'logo' ? ['png', 'jpg', 'jpeg', 'svg', 'webp'] : ['mp3', 'm4a', 'wav', 'ogg', 'aac']
    if (!okExt.includes(ext)) return res.status(400).json({ error: kind === 'logo' ? 'Image PNG ou JPG attendue' : 'Fichier MP3 attendu' })
    if (kind === 'track' && c.tracks.length >= 30) return res.status(400).json({ error: 'Trop de musiques' })
    const file = `${crypto.randomBytes(5).toString('hex')}.${ext}`
    fs.mkdirSync(path.dirname(mediaFile(c, file)), { recursive: true })
    fs.writeFileSync(mediaFile(c, file), buf)
    if (kind === 'logo') {
      if (c.logo) fs.rmSync(mediaFile(c, c.logo.file), { force: true })
      c.logo = { file, at: Date.now() }
    } else c.tracks.push({ id: file.split('.')[0], file, name: name.replace(/\.[a-z0-9]+$/i, ''), size: buf.length })
    save()
    res.json({ ok: true })
  })
  r.get('/api/contests/:id/media/:file', (req, res) => {
    const c = contestOf(req, res, false)
    if (!c) return
    const f = mediaFile(c, req.params.file)
    if (!fs.existsSync(f)) return res.status(404).end()
    res.set('Cache-Control', 'public, max-age=86400')
    res.sendFile(f)
  })

  // un vote peut avoir son propre nom de domaine (ex. nejmatoulakoum.ma) : la page d'accueil y ouvre le vote
  const hostOf = (req) => String(req.get('x-forwarded-host') || req.get('host') || '').toLowerCase().split(',')[0].trim().split(':')[0].replace(/^www\./, '')
  const contestOfHost = (req) => {
    const h = hostOf(req)
    return h ? Object.values(db.contests).find((x) => (x.domains ?? []).includes(h)) : null
  }
  r.get('/', (req, res, next) => {
    const c = contestOfHost(req)
    if (!c) return next()
    res.set('Cache-Control', 'no-store').redirect(302, `/v/${c.id}`)
  })
  // l'écran projeté de la session en cours sur ce domaine (le raccourci du bureau ne change jamais)
  r.get('/ecran', (req, res, next) => {
    const c = contestOfHost(req)
    if (!c) return next()
    res.set('Cache-Control', 'no-store').redirect(302, `/v/${c.id}/ecran`)
  })
  r.post('/api/contests', (req, res) => {
    if (Object.keys(db.contests).length >= 100) return res.status(429).json({ error: 'Trop de votes' })
    const tables = Math.min(30, Math.max(2, Math.round(num(req.body?.tables, 10))))
    const id = crypto.randomBytes(5).toString('hex')
    const c = (db.contests[id] = {
      id,
      key: newKey(),
      title: str(req.body?.title, 80) || 'Vote',
      tables,
      expected: Math.max(0, Math.round(num(req.body?.expected, 0))),
      studios: {},
      categories: CATEGORIES,
      phase: 'wait',
      screen: { mode: 'slide', cat: 0, step: 'affiche' },
      voters: {},
      show: newShow(),
      tracks: [],
      stepMusic: {},
      music: { track: null, playing: false, loop: false, nonce: 0 },
      createdAt: Date.now(),
    })
    save()
    res.json({ id, key: c.key })
  })
  // téléphone : titre, studios, phase, et son propre vote s'il existe
  r.get('/api/contests/:id', (req, res) => {
    const c = contestOf(req, res, false)
    if (!c) return
    const me = c.voters[uidOf(req)]
    res.json({
      title: c.title,
      tables: c.tables,
      phase: c.phase,
      categories: c.categories,
      studios: Array.from({ length: c.tables }, (_, i) => ({ table: i + 1, name: studioName(c, i + 1) })),
      me: me ? { name: me.name, table: me.table, votes: me.votes } : null,
    })
  })
  r.post('/api/contests/:id/vote', (req, res) => {
    const c = contestOf(req, res, false)
    if (!c) return
    const uid = uidOf(req)
    if (!uid) return res.status(400).json({ error: 'Téléphone non reconnu, rechargez la page.' })
    if (c.phase === 'wait') return res.status(409).json({ error: 'Le vote n’est pas encore ouvert.' })
    if (c.phase !== 'open') return res.status(409).json({ error: 'Le vote est terminé.' })
    if (c.voters[uid]) return res.status(409).json({ error: 'Vous avez déjà voté avec ce téléphone.' })
    const table = Math.round(num(req.body?.table, 0))
    if (table < 1 || table > c.tables) return res.status(400).json({ error: 'Scannez le QR code de votre table.' })
    const name = str(req.body?.name, 60).replace(/\s+/g, ' ').trim()
    if (nameKey(name).length < 2) return res.status(400).json({ error: 'Écrivez votre prénom et votre nom.' })
    if (Object.values(c.voters).some((v) => v.table === table && nameKey(v.name) === nameKey(name)))
      return res.status(409).json({ error: 'Cette personne a déjà voté.' })
    const votes = {}
    for (const cat of c.categories) {
      const t = Math.round(num(req.body?.votes?.[cat.id], 0))
      if (t < 1 || t > c.tables) return res.status(400).json({ error: `Choix manquant : ${cat.label}` })
      if (t === table) return res.status(400).json({ error: 'Vous ne pouvez pas voter pour votre propre studio.' })
      votes[cat.id] = t
    }
    c.voters[uid] = { name, table, votes, at: Date.now() }
    save()
    res.json({ ok: true })
  })
  // animateur et écran projeté (avec la clé)
  r.get('/api/contests/:id/admin', (req, res) => {
    const c = contestOf(req, res, true)
    if (!c) return
    const voters = Object.entries(c.voters)
      .map(([uid, v]) => ({ uid, name: v.name, table: v.table, at: v.at }))
      .sort((a, b) => a.table - b.table || a.at - b.at)
    res.json({
      id: c.id,
      title: c.title,
      tables: c.tables,
      expected: c.expected,
      phase: c.phase,
      screen: c.screen,
      studios: Array.from({ length: c.tables }, (_, i) => ({ table: i + 1, name: (c.studios[i + 1] || '').trim(), label: studioName(c, i + 1) })),
      voters,
      votersCount: voters.length,
      results: contestResults(c),
      domains: c.domains ?? [],
      ...showOf(c),
    })
  })
  r.post('/api/contests/:id/admin', (req, res) => {
    const c = contestOf(req, res, true)
    if (!c) return
    const b = req.body ?? {}
    if (b.title !== undefined) c.title = str(b.title, 80) || c.title
    if (b.expected !== undefined) c.expected = Math.max(0, Math.round(num(b.expected, c.expected)))
    if (b.studios && typeof b.studios === 'object')
      for (const [t, n] of Object.entries(b.studios)) if (Number(t) >= 1 && Number(t) <= c.tables) c.studios[Number(t)] = str(n, 50)
    if (['wait', 'open', 'closed'].includes(b.phase)) c.phase = b.phase
    if (b.screen && SCREEN_MODES.includes(b.screen.mode))
      c.screen = {
        mode: b.screen.mode,
        cat: Math.min(c.categories.length - 1, Math.max(0, Math.round(num(b.screen.cat, 0)))),
        step: str(b.screen.step, 30),
      }
    if (Array.isArray(b.domains)) {
      // prendre un domaine à une autre session demande la clé de cette session (envoyée par la page)
      const keys = Array.isArray(b.ownerKeys) ? b.ownerKeys.map((x) => str(x, 64)) : []
      for (const d of b.domains) {
        const owner = Object.values(db.contests).find((o) => o !== c && (o.domains ?? []).includes(String(d).toLowerCase().replace(/^www\./, '')))
        if (owner && !keys.includes(owner.key))
          return res.status(403).json({ error: `${d} est utilisé par la session « ${owner.title} ». Ouvrez d’abord sa télécommande sur cet appareil.` })
      }
      c.domains = b.domains.map((d) => str(d, 100).toLowerCase().trim().replace(/^www\./, '')).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d))
      // un domaine ne mène qu'à une session : on le retire des autres
      for (const o of Object.values(db.contests)) if (o !== c && o.domains) o.domains = o.domains.filter((d) => !c.domains.includes(d))
    }
    const sh = c.show
    const now = Date.now()
    // la roue tire un studio au hasard parmi ceux qui ne sont pas encore passés
    if (b.spin === true) {
      const pool = studiosOf(c).map((x) => x.table).filter((t) => !sh.presented.includes(t))
      if (!pool.length) return res.status(409).json({ error: 'Tous les studios sont passés' })
      const target = pool[crypto.randomInt(pool.length)]
      sh.presented.push(target)
      sh.wheel = { spin: sh.wheel.spin + 1, target, pool, at: now }
      sh.timer = { ...sh.timer, endsAt: null, left: sh.timer.duration }
      c.screen = { mode: 'wheel', cat: 0, step: 'scene' }
      // musique d'entrée du studio : démarre quand la roue s'arrête (7 s), en boucle jusqu'au chrono
      const list = entranceOf(c)
      if (list.length) {
        const track = list[(c.entranceIdx ?? 0) % list.length]
        c.entranceIdx = ((c.entranceIdx ?? 0) + 1) % list.length
        c.music = { track, playing: true, loop: true, nonce: c.music.nonce + 1, startAt: now + 7000, entrance: true }
      }
    }
    // studio absent : il retourne dans la roue
    if (b.undoSpin === true && sh.wheel.target) {
      sh.presented = sh.presented.filter((t) => t !== sh.wheel.target)
      sh.wheel = { ...sh.wheel, target: null, pool: [], at: now }
      if (c.music.entrance && c.music.playing) c.music = { ...c.music, playing: false, nonce: c.music.nonce + 1 }
    }
    if (b.resetShow === true) {
      sh.presented = []
      sh.wheel = { spin: sh.wheel.spin, target: null, pool: [], at: now }
      sh.timer = { ...sh.timer, endsAt: null, left: sh.timer.duration }
    }
    if (b.timerDuration !== undefined) {
      const d = Math.min(3600000, Math.max(10000, Math.round(num(b.timerDuration, 180000))))
      sh.timer = { duration: d, endsAt: null, left: d }
    }
    // le chrono démarre : la musique d'entrée s'efface
    if (b.timer === 'start' && c.music.entrance && c.music.playing) c.music = { ...c.music, playing: false, nonce: c.music.nonce + 1 }
    if (b.timer) {
      const t = sh.timer
      const left = t.endsAt ? Math.max(0, t.endsAt - now) : t.left
      if (b.timer === 'start') sh.timer = { ...t, endsAt: now + t.duration, left: t.duration }
      else if (b.timer === 'pause') sh.timer = { ...t, endsAt: null, left }
      else if (b.timer === 'resume' && left > 0) sh.timer = { ...t, endsAt: now + left, left }
      else if (b.timer === 'add') sh.timer = t.endsAt ? { ...t, endsAt: Math.max(t.endsAt, now) + 30000 } : { ...t, left: left + 30000 }
      else if (b.timer === 'reset') sh.timer = { ...t, endsAt: null, left: t.duration }
    }
    // musique : jouée par l'écran projeté
    if (b.music) {
      const m = c.music
      if (b.music.play) {
        const tr = c.tracks.find((x) => x.id === b.music.play)
        if (tr) c.music = { track: tr.id, playing: true, loop: !!b.music.loop, nonce: m.nonce + 1 }
      } else if (b.music.stop) c.music = { ...m, playing: false, nonce: m.nonce + 1 }
    }
    if (Array.isArray(b.entranceTracks)) {
      c.entranceTracks = b.entranceTracks.filter((id) => c.tracks.some((x) => x.id === id)).slice(0, 30)
      c.entranceIdx = 0
      delete c.entranceTrack
    }
    if (b.stepMusic && typeof b.stepMusic === 'object')
      for (const [st, tr] of Object.entries(b.stepMusic)) {
        if (tr && c.tracks.some((x) => x.id === tr)) c.stepMusic[str(st, 30)] = tr
        else delete c.stepMusic[str(st, 30)]
      }
    if (b.removeTrack) {
      const tr = c.tracks.find((x) => x.id === b.removeTrack)
      if (tr) {
        fs.rmSync(mediaFile(c, tr.file), { force: true })
        c.tracks = c.tracks.filter((x) => x !== tr)
        for (const [st, id] of Object.entries(c.stepMusic)) if (id === tr.id) delete c.stepMusic[st]
        if (c.entranceTracks) c.entranceTracks = c.entranceTracks.filter((id) => id !== tr.id)
        if (c.entranceTrack === tr.id) delete c.entranceTrack
        if (c.music.track === tr.id) c.music = { ...c.music, playing: false, nonce: c.music.nonce + 1 }
      }
    }
    if (b.hook !== undefined) c.hook = str(b.hook, 120).trim()
    if (b.hookAr !== undefined) c.hookAr = str(b.hookAr, 120).trim()
    if (b.arabic !== undefined) c.arabic = !!b.arabic
    if (b.accent !== undefined) c.accent = /^#[0-9a-f]{6}$/i.test(b.accent) ? b.accent : null
    if (b.removeLogo === true && c.logo) {
      fs.rmSync(mediaFile(c, c.logo.file), { force: true })
      delete c.logo
    }
    if (b.removeVoter) delete c.voters[str(b.removeVoter, 64)]
    if (b.resetVotes === true) c.voters = {}
    save()
    res.json({ ok: true })
  })

  // ---------- La Machine à idées (MetaBlob) : server/idees.js ----------
  mountIdees(r, { db, save, str, num, uidOf })

  r.use('/api', (_req, res) => res.status(404).json({ error: 'Route inconnue' }))

  return { router: r, INSTANCE, DATA_FILE, lanUrl }
}

// ---------- Espaces ----------
const mainSpace = createSpace(ROOT_DATA)
const byHost = new Map()
const spacesDir = path.join(ROOT_DATA, 'espaces')
const extraSpaces = []
if (fs.existsSync(spacesDir)) {
  for (const name of fs.readdirSync(spacesDir)) {
    const dir = path.join(spacesDir, name)
    if (!fs.existsSync(path.join(dir, 'instance.json'))) continue
    const space = createSpace(dir)
    extraSpaces.push({ name, space })
    for (const h of space.INSTANCE.hosts ?? []) byHost.set(String(h).toLowerCase(), space)
  }
}
/** L'espace qui correspond à l'adresse appelée (sinon l'espace principal) */
function spaceOf(req) {
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').toLowerCase().split(',')[0].trim()
  return byHost.get(host) || byHost.get(host.split(':')[0]) || mainSpace
}

// ---------- API ----------

const app = express()
app.disable('x-powered-by')
// corps JSON limités à 300 ko, sauf l'import d'une présentation complète (fichier PowerPoint compris)
const smallJson = express.json({ limit: '300kb' })
app.use((req, res, next) => (req.path === '/api/import' ? next() : smallJson(req, res, next)))
app.use('/api', (req, res, next) => {
  // no-cache = le navigateur revalide à chaque fois (ETag → 304 si rien n'a changé)
  res.set('Cache-Control', 'no-cache')
  // Le module PowerPoint peut être ouvert depuis un autre site Live (ex. celui de Dan pour une diapo
  // ICF) : on accepte ses appels. Pas de cookies ici, les droits passent par les clés en en-tête.
  res.set('Access-Control-Allow-Origin', '*')
  res.set('Access-Control-Allow-Headers', 'content-type, x-uid, x-key')
  res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.set('Access-Control-Max-Age', '86400')
  if (req.method === 'OPTIONS') return res.status(204).end()
  next()
})


app.set('trust proxy', true)
app.use((req, res, next) => spaceOf(req).router(req, res, next))

// ---------- Site (après `npm run build`) ----------

if (fs.existsSync(DIST)) {
  const noStore = (res) => res.set('Cache-Control', 'no-store')
  app.use(
    express.static(DIST, {
      index: 'index.html',
      setHeaders: (res, file) => {
        // la page (et celles du module) toujours fraîche ; les fichiers à empreinte, gardés un an
        if (/\.html$/.test(file)) noStore(res)
        else if (/[\\/]assets[\\/]/.test(file)) res.set('Cache-Control', 'public, max-age=31536000, immutable')
      },
    }),
  )
  app.get('/assets/*', (_req, res) => res.status(404).end())
  app.get('*', (_req, res) => {
    noStore(res)
    res.sendFile(path.join(DIST, 'index.html'))
  })
} else {
  app.get('/', (_req, res) =>
    res.type('text').send('API Live en marche. Le site n’est pas construit : lancez `npm run build`, ou utilisez `npm run dev`.'),
  )
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Live — serveur démarré`)
  console.log(`  Sur ce PC      : http://localhost:${PORT}`)
  console.log(`  Téléphones     : ${mainSpace.INSTANCE.publicUrl || process.env.PUBLIC_URL || mainSpace.lanUrl}   (même Wi-Fi)`)
  console.log(`  Données        : ${mainSpace.DATA_FILE}`)
  for (const e of extraSpaces) console.log(`  Espace ${e.name}  : ${(e.space.INSTANCE.hosts ?? []).join(', ')}`)
  console.log('')
})
