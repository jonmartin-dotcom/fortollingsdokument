// Tolldokument fra faktura: nettsiden lageret bruker.
// Data (produktregister, faste opplysninger, nummerserie, arkiv og brukere) ligger i Supabase.
// Fakturaen leses av Claude via Workeren (/api/read-invoice), så API-nøkkelen aldri når nettleseren.
import { createClient } from '@supabase/supabase-js'
import { jsPDF } from 'jspdf'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import './form.js'
import { SUPABASE_URL, SUPABASE_KEY } from './config.js'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
const sb = createClient(SUPABASE_URL, SUPABASE_KEY)
const F = window.CustomsForm

const $ = s => document.querySelector(s)
const DEF_FIXED = {
  sender: 'Immitec Norge AS\nC/O Logista lager & 3PL\nNO 956 118 131\n956 118 131 MVA\nBorgeskogen 65\n3160 Stokke\nNorge',
  invoiceTo: 'Immitec Sverige AB\n556543-1771\nSE556543177101\nSjöviksvägen 4\n31131 Falkenberg\nSweden',
  terms: 'DAP', tollkreditt: 'GTS041090', eori: 'SE5565431771', hs: '2106909285'
}
const HS = '2106909285'

let fixed = { ...DEF_FIXED }, products = []
let docs = [], cur = -1, ctl = null, nextNo = null, me = null, myRole = null, started = false

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v)
  }
  for (const c of kids.flat()) if (c != null) e.append(c)
  return e
}
const today = () => { const d = new Date(); return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear() }
const blank = v => !String(v ?? '').trim()
const status = (msg, err) => { const s = $('#status'); s.textContent = msg; s.className = err ? 'err' : '' }
const busy = on => { $('#status').classList.toggle('spin', on); $('#stop').hidden = !on; $('#pick').disabled = on }
const errText = e => (e && (e.message || e.error_description)) || 'ukjent feil'

/* ---------- Innlogging ---------- */
let loginMode = 'in'
function setLoginMode(m) {
  loginMode = m
  $('#l-title').textContent = { in: 'Logg inn', up: 'Opprett konto', reset: 'Glemt passord', newpw: 'Velg nytt passord' }[m]
  $('#l-submit').textContent = { in: 'Logg inn', up: 'Opprett konto', reset: 'Send lenke', newpw: 'Lagre passord' }[m]
  $('#l-name-row').hidden = m !== 'up'
  $('#l-email-row').hidden = m === 'newpw'
  $('#l-email').required = m !== 'newpw'
  $('#l-pw-row').hidden = m === 'reset'
  $('#l-pw').required = m !== 'reset'
  $('#l-pw-label').textContent = m === 'newpw' ? 'Nytt passord' : 'Passord'
  $('#l-pw').autocomplete = m === 'in' ? 'current-password' : 'new-password'
  $('#l-mode-in').hidden = m === 'in'
  $('#l-mode-up').hidden = m !== 'in'
  $('#l-mode-reset').hidden = m !== 'in'
  lmsg('')
}
const lmsg = (t, ok) => { const m = $('#l-msg'); m.textContent = t; m.className = 'lmsg' + (ok ? ' ok' : '') }
$('#l-mode-in').onclick = () => setLoginMode('in')
$('#l-mode-up').onclick = () => setLoginMode('up')
$('#l-mode-reset').onclick = () => setLoginMode('reset')
$('#login').onsubmit = async e => {
  e.preventDefault()
  const email = $('#l-email').value.trim(), password = $('#l-pw').value
  $('#l-submit').disabled = true; lmsg('')
  try {
    if (loginMode === 'in') {
      const { error } = await sb.auth.signInWithPassword({ email, password })
      if (error) lmsg(error.message === 'Invalid login credentials' ? 'Feil e-post eller passord.' : error.message)
    } else if (loginMode === 'up') {
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: $('#l-name').value.trim() }, emailRedirectTo: location.origin } })
      if (error) lmsg(error.message)
      else if (!data.session) lmsg('Sjekk e-posten din for å bekrefte kontoen.', true)
    } else if (loginMode === 'reset') {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin })
      lmsg(error ? error.message : 'Hvis kontoen finnes, har vi sendt en lenke på e-post.', !error)
    } else {
      const { error } = await sb.auth.updateUser({ password })
      if (error) lmsg(error.message); else { setLoginMode('in'); onSession((await sb.auth.getSession()).data.session) }
    }
  } finally { $('#l-submit').disabled = false }
}
async function logout() { await sb.auth.signOut(); location.hash = ''; location.reload() }
$('#logout').onclick = logout
$('#p-logout').onclick = logout
$('#p-reload').onclick = () => location.reload()

function show(which) {
  $('#auth').hidden = which !== 'auth'
  $('#pending').hidden = which !== 'pending'
  $('#app').hidden = which !== 'app'
  $('#nav').hidden = which !== 'app'
}

async function onSession(session) {
  if (!session) { me = null; show('auth'); return }
  if (me && me.id === session.user.id && started) return
  me = session.user
  const { data: role, error } = await sb.rpc('toll_join')
  if (error) { show('auth'); lmsg('Databasen er ikke satt opp for tolldokumenter ennå (kjør SQL-filen i Supabase). ' + errText(error)); return }
  myRole = role
  if (role !== 'admin' && role !== 'user') { $('#p-email').textContent = me.email; show('pending'); return }
  $('#t-brukere').hidden = role !== 'admin'
  show('app')
  if (!started) { started = true; await loadAll(); route() }
}

sb.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') { show('auth'); setLoginMode('newpw'); return }
  if (event === 'SIGNED_OUT') { me = null; show('auth'); return }
  if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') setTimeout(() => onSession(session), 0)
})

/* ---------- Navigasjon ---------- */
const views = ['lag', 'arkiv', 'produkter', 'faste', 'brukere']
function route() {
  let v = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'lag'
  if (v === 'brukere' && myRole !== 'admin') v = 'lag'
  $('#hero').hidden = v !== 'lag'
  for (const n of views) { $('#v-' + n).hidden = n !== v; const t = $('#t-' + n); v === n ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current') }
  if (v === 'arkiv') loadArchive()
  if (v === 'brukere') loadUsers()
  if (v === 'faste') loadSettings()
}
addEventListener('hashchange', () => { if (started) route() })

/* ---------- Lasting og lagring ---------- */
async function loadAll() {
  await Promise.all([loadProducts(), loadSettings()])
}
async function loadProducts() {
  const { data, error } = await sb.from('toll_products').select('*').order('name')
  if (error) { $('#pmsg').textContent = 'Kunne ikke hente registeret: ' + errText(error); return }
  products = data.map(p => ({ id: p.id, art: p.art, name: p.name, aliases: p.aliases || [], price: p.price, origin: p.origin, hs: p.hs }))
  renderProducts()
}
async function loadSettings() {
  const { data, error } = await sb.from('toll_settings').select('*').eq('id', 1).maybeSingle()
  if (error) { $('#fmsg').textContent = 'Kunne ikke hente faste opplysninger: ' + errText(error); return }
  if (data) {
    fixed = { sender: data.sender, invoiceTo: data.invoice_to, terms: data.terms, tollkreditt: data.tollkreditt, eori: data.eori, hs: data.hs }
    nextNo = data.next_no
  }
  renderFixed(); showNext()
}
async function saveProducts(msgEl) {
  msgEl.textContent = 'Lagrer…'; msgEl.className = 'note'
  const { data, error } = await sb.rpc('toll_save_products', { p_products: products })
  if (error) { msgEl.textContent = 'Kunne ikke lagre: ' + errText(error); return false }
  products = data.map(p => ({ id: p.id, art: p.art, name: p.name, aliases: p.aliases || [], price: p.price, origin: p.origin, hs: p.hs }))
  renderProducts()
  msgEl.textContent = 'Lagret for alle som bruker siden.'; msgEl.className = 'saved'
  return true
}

/* ---------- Produktregister ---------- */
function renderProducts() {
  const tb = $('#ptable tbody'); tb.replaceChildren()
  products.forEach((p, i) => {
    const inp = (k, cls) => el('input', { class: cls || '', value: p[k], 'aria-label': k, oninput: e => { p[k] = e.target.value; $('#pmsg').textContent = 'Ikke lagret' } })
    const alias = el('input', { value: (p.aliases || []).join('; '), 'aria-label': 'Navn på faktura', title: 'Navn produktet har hatt på fakturaer. Skill med semikolon.',
      oninput: e => { p.aliases = e.target.value.split(';').map(x => x.trim()).filter(Boolean); $('#pmsg').textContent = 'Ikke lagret' } })
    tb.append(el('tr', {}, el('td', {}, inp('art', 'w-hs')), el('td', {}, inp('name')), el('td', {}, alias), el('td', { class: 'num' }, inp('price', 'w-p' + (blank(p.price) ? ' miss' : ''))), el('td', {}, inp('origin', 'w-o')), el('td', {}, inp('hs', 'w-hs')),
      el('td', {}, el('button', { class: 'x', title: 'Fjern', 'aria-label': 'Fjern ' + p.name, onclick: () => { products.splice(i, 1); renderProducts(); $('#pmsg').textContent = 'Ikke lagret' } }, '✕'))))
  })
  const dl = $('#plist') || document.body.appendChild(el('datalist', { id: 'plist' }))
  dl.replaceChildren(...products.map(p => el('option', { value: p.name })))
}
$('#padd').onclick = () => { products.push({ id: '', art: '', name: '', aliases: [], price: '', origin: '', hs: fixed.hs || HS }); renderProducts() }
$('#psave').onclick = () => { products = products.filter(p => !blank(p.name)); renderProducts(); saveProducts($('#pmsg')) }

/* ---------- Faste opplysninger ---------- */
function renderFixed() { for (const k of Object.keys(DEF_FIXED)) $('#f-' + k).value = fixed[k] ?? '' }
for (const k of Object.keys(DEF_FIXED)) $('#f-' + k).addEventListener('input', e => { fixed[k] = e.target.value; $('#fmsg').textContent = 'Ikke lagret' })
$('#f-next').addEventListener('input', () => { $('#fmsg').textContent = 'Ikke lagret' })
$('#fsave').onclick = async () => {
  const msg = $('#fmsg'); msg.textContent = 'Lagrer…'; msg.className = 'note'
  const row = { sender: fixed.sender, invoice_to: fixed.invoiceTo, terms: fixed.terms, tollkreditt: fixed.tollkreditt, eori: fixed.eori, hs: fixed.hs, updated_at: new Date().toISOString() }
  const n = parseInt($('#f-next').value, 10)
  if (Number.isInteger(n) && n > 0 && n !== nextNo) row.next_no = n
  const { data, error } = await sb.from('toll_settings').update(row).eq('id', 1).select().maybeSingle()
  if (error || !data) { msg.textContent = 'Kunne ikke lagre: ' + (error ? errText(error) : 'ingen tilgang'); return }
  nextNo = data.next_no; showNext()
  msg.textContent = 'Lagret for alle som bruker siden.'; msg.className = 'saved'
}

/* ---------- Fortollings NO-serie ---------- */
function showNext() {
  const f = $('#f-next'); if (f && document.activeElement !== f && nextNo != null) f.value = nextNo
  const s = $('#d-shippingNo'); if (s) s.placeholder = nextNo != null ? 'Tildeles ved nedlasting: ' + nextNo : 'Tildeles ved nedlasting'
}
// Henter n numre fra serien. Databasen låser raden, så to på lageret aldri får samme nummer.
async function takeNumbers(n) {
  const { data, error } = await sb.rpc('toll_take_numbers', { n })
  if (error) throw error
  nextNo = data + n; showNext()
  return data
}

/* ---------- Dokumentmodell ---------- */
function newDoc(label) {
  return { label: label || 'Nytt dokument', shippingNo: '', parcels: '', grossWeight: '', date: today(), terms: fixed.terms, tollkreditt: fixed.tollkreditt, eori: fixed.eori, sender: fixed.sender, invoiceTo: fixed.invoiceTo, consignee: '', lines: [] }
}
// "Oxytarm 120 st" og "OxyTarm 120stk;" blir begge "oxytarm120"
const norm = x => String(x ?? '').toLowerCase().replace(/\b(stk|st|tbl|tabl|tabletter|kapsler|caps)\b/g, '').replace(/[^a-z0-9æøåäö]/g, '')
const byName = name => { const k = norm(name); return k ? products.find(p => norm(p.name) === k || (p.aliases || []).some(a => norm(a) === k)) : null }
// Kjenner igjen et produkt: artikkelnummer, så navn fra tidligere fakturaer, så Claudes forslag.
function matchLine(l) {
  const art = String(l.artNr || '').trim()
  let p = art && products.find(x => x.art && x.art.trim() === art)
  if (p) return [p, 'artikkelnummer']
  p = byName([l.product, l.size].filter(Boolean).join(' '))
  if (p) return [p, 'navn']
  p = l.catalogId && products.find(x => x.id === l.catalogId)
  return p ? [p, 'claude'] : [null, null]
}
// Lærer fra et ferdig dokument: tollnr., land, pris, artikkelnummer og fakturanavn.
async function learn(list) {
  await loadProducts() // ta med endringer andre har gjort siden siden ble åpnet
  let changed = 0, added = 0
  for (const l of list.flatMap(d => d.lines)) {
    if (blank(l.desc)) continue
    let p = (!blank(l.art) && products.find(x => x.art === l.art.trim())) || (l.invoiceName && byName(l.invoiceName)) || byName(l.desc)
    if (!p) { p = { id: '', art: '', name: l.desc, aliases: [], price: '', origin: '', hs: '' }; products.push(p); added++ }
    const before = JSON.stringify(p)
    p.name = l.desc.trim()
    if (!blank(l.art) && blank(p.art)) p.art = l.art.trim()
    if (!blank(l.hs)) p.hs = l.hs.trim()
    if (!blank(l.origin)) p.origin = l.origin.trim().toUpperCase()
    if (!blank(l.price)) p.price = l.price.trim().replace(',', '.')
    if (l.invoiceName && !(p.aliases || []).some(a => norm(a) === norm(l.invoiceName))) p.aliases = [...(p.aliases || []), l.invoiceName]
    if (JSON.stringify(p) !== before) changed++
  }
  if (changed) await saveProducts($('#pmsg'))
  return { changed, added }
}

function missingList(d) {
  const m = []
  if (blank(d.parcels)) m.push('Antall kolli')
  if (blank(d.grossWeight)) m.push('Bruttovekt')
  if (blank(d.consignee)) m.push('Varemottaker')
  if (blank(d.date)) m.push('Dato')
  if (!d.lines.length) m.push('Varelinjer')
  d.lines.forEach((l, i) => {
    const n = blank(l.desc) ? 'linje ' + (i + 1) : l.desc.replace(/;$/, '')
    const f = [['qty', 'antall'], ['desc', 'beskrivelse'], ['hs', 'tollnr.'], ['origin', 'land'], ['price', 'pris']].filter(([k]) => blank(l[k])).map(([, t]) => t)
    if (f.length) m.push(n + ': ' + f.join(', '))
  })
  return m
}

/* ---------- Redigering ---------- */
function renderDocs() {
  $('#docs').replaceChildren(...docs.map((d, i) => el('button', { 'aria-pressed': String(i === cur), onclick: () => { cur = i; renderDocs(); renderEditor() } }, (i + 1) + '. ' + (d.consignee.split('\n')[0] || d.label))))
}
let previewTimer = 0
function renderEditor() {
  const box = $('#editor')
  if (cur < 0) { box.replaceChildren(el('div', { class: 'empty' }, 'Ingen dokumenter ennå. Last opp en faktura, eller start med et tomt dokument.')); return }
  const d = docs[cur]
  const fld = (k, lab, opts = {}) => {
    const id = 'd-' + k
    const tag = opts.area ? 'textarea' : 'input'
    const e = el(tag, { id, class: opts.req && blank(d[k]) ? 'miss' : '', placeholder: opts.ph || '', inputmode: opts.num ? 'decimal' : null })
    e.value = d[k]
    e.addEventListener('input', () => { d[k] = e.value; if (opts.req) e.classList.toggle('miss', blank(e.value)); if (k === 'consignee') renderDocs(); changed() })
    return el('div', {}, el('label', { for: id }, lab), e)
  }
  const tbody = el('tbody')
  const totalEl = el('span'), missEl = el('div')
  const drawLines = () => {
    tbody.replaceChildren(...d.lines.map((l, i) => {
      const amt = el('td', { class: 'amt' })
      const upd = () => { const a = F.lineAmount(l); amt.textContent = a === null ? '–' : a.toFixed(2) }
      const inp = (k, cls, extra = {}) => {
        const e = el('input', { class: cls + (blank(l[k]) ? ' miss' : ''), 'aria-label': k + ' linje ' + (i + 1), ...extra })
        e.value = l[k]
        e.addEventListener('input', () => { l[k] = e.value; e.classList.toggle('miss', blank(e.value)); upd(); changed() })
        return e
      }
      const desc = inp('desc', '', { list: 'plist' })
      desc.addEventListener('change', () => {
        const p = byName(desc.value); if (!p) return
        if (blank(l.price)) l.price = p.price; if (blank(l.origin)) l.origin = p.origin; if (blank(l.hs)) l.hs = p.hs; if (blank(l.art)) l.art = p.art
        l.matchedBy = 'valgt'; drawLines(); changed()
      })
      const how = { artikkelnummer: 'kjent på art.nr.', navn: 'kjent på navn', claude: 'foreslått av Claude', valgt: 'valgt fra registeret' }[l.matchedBy]
      const tag = l.invoiceName ? el('div', { class: 'from' }, 'Faktura: ' + l.invoiceName, el('span', { class: 'chip' + (how ? '' : ' new') }, how || 'nytt produkt')) : null
      upd()
      return el('tr', {},
        el('td', { class: 'num' }, inp('qty', 'w-q', { inputmode: 'numeric' })), el('td', {}, desc, tag), el('td', {}, inp('hs', 'w-hs')), el('td', {}, inp('origin', 'w-o')),
        el('td', { class: 'num' }, inp('price', 'w-p', { inputmode: 'decimal' })), amt,
        el('td', {},
          el('button', { class: 'x', title: 'Fjern linje', 'aria-label': 'Fjern linje ' + (i + 1), onclick: () => { d.lines.splice(i, 1); drawLines(); changed() } }, '✕')))
    }))
  }
  const refreshSummary = () => {
    const t = F.docTotal(d); totalEl.textContent = t === null ? 'mangler pris eller antall' : t.toFixed(2) + ' kr'
    const m = missingList(d)
    missEl.replaceChildren(m.length
      ? el('div', { class: 'missing' }, el('strong', {}, m.length + ' felt mangler før dokumentet er komplett'), el('ul', {}, m.map(s => el('li', {}, s))))
      : el('div', { class: 'done' }, el('strong', {}, 'Alle felt er fylt ut.'), ' Dokumentet er klart til utskrift.'))
  }
  function changed() { refreshSummary(); clearTimeout(previewTimer); previewTimer = setTimeout(drawPreview, 350) }
  drawLines()
  const canvas = el('canvas', { 'aria-label': 'Forhåndsvisning av tolldokumentet' })
  const learnBox = el('input', { type: 'checkbox', id: 'learn', checked: true })
  const dlOne = el('button', { class: 'pri', onclick: () => finish([d], 'download') }, 'Last ned PDF')
  const prOne = el('button', { onclick: () => finish([d], 'print') }, 'Skriv ut')
  const dlAll = docs.length > 1 ? el('button', { onclick: () => finish(docs, 'download') }, 'Last ned alle (' + docs.length + ')') : null
  const rm = el('button', { onclick: () => { docs.splice(cur, 1); cur = Math.min(cur, docs.length - 1); renderDocs(); renderEditor() } }, 'Lukk dokument')
  box.replaceChildren(el('div', { class: 'work' },
    el('div', {},
      d.archiveId ? el('p', { class: 'note' }, 'Åpnet fra arkivet. Endringer lagres i arkivet når du laster ned eller skriver ut på nytt.') : null,
      el('div', { class: 'grid' }, fld('shippingNo', 'Shipping no. (Fortollings NO)', { ph: nextNo != null ? 'Tildeles ved nedlasting: ' + nextNo : 'Tildeles ved nedlasting' }), fld('parcels', 'Antall kolli', { req: true, num: true }), fld('grossWeight', 'Bruttovekt (kg)', { req: true, num: true, ph: 'f.eks. 69.000' }), fld('date', 'Dato', { req: true })),
      el('div', { class: 'grid3' }, fld('consignee', 'Varemottaker (consignee)', { area: true, req: true }), fld('invoiceTo', 'Fakturamottaker', { area: true }), fld('sender', 'Avsender', { area: true })),
      el('div', { class: 'grid' }, fld('terms', 'Leveringsbetingelse'), fld('tollkreditt', 'Tollkredittnr.'), fld('eori', 'EORI-nr.')),
      el('h2', {}, 'Varelinjer'),
      el('div', { class: 'scroll' }, el('table', { class: 'lines' }, el('thead', {}, el('tr', {}, el('th', { class: 'num' }, 'Antall'), el('th', {}, 'Beskrivelse'), el('th', {}, 'Tollnr.'), el('th', {}, 'Land'), el('th', { class: 'num' }, 'Pris SEK'), el('th', { class: 'num' }, 'Beløp'), el('th', {}))), tbody)),
      el('div', { class: 'total' }, el('span', {}, 'Total value SEK'), totalEl),
      el('div', { class: 'actions' }, el('button', { class: 'sm', onclick: () => { d.lines.push({ qty: '', desc: '', hs: fixed.hs || HS, origin: '', price: '', art: '', invoiceName: '' }); drawLines(); changed() } }, 'Legg til linje')),
      missEl,
      el('label', { class: 'chk', for: 'learn' }, learnBox, 'Husk tollnr., land og pris for disse produktene til neste gang'),
      el('div', { class: 'actions' }, dlOne, prOne, dlAll, rm),
      el('p', { class: 'note', id: 'dlmsg' }, 'Stempel og signatur i midten legges på av lageret etter utskrift.')),
    el('div', { class: 'sheet' }, el('div', { class: 'paper' }, canvas), el('div', { class: 'cap' }, 'Slik blir dokumentet. Tomme felt skrives ut tomme.'))))
  refreshSummary()
  drawPreview()
}
const fileName = d => 'Tolldokument_' + (blank(d.shippingNo) ? '' : d.shippingNo.trim() + '_') + d.date.replace(/\./g, '-') + '_' + ((d.consignee.split('\n')[0] || 'dokument').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')) + '.pdf'
const makePdf = list => F.buildCustomsPdf(jsPDF, list)
const buildPdf = list => makePdf(list).output('arraybuffer')

let drawing = Promise.resolve()
function drawPreview() {
  const c = document.querySelector('.sheet canvas'); if (!c || cur < 0) return
  const d = docs[cur]
  drawing = drawing.then(async () => {
    try {
      const task = pdfjsLib.getDocument({ data: new Uint8Array(buildPdf([d])) })
      const pdf = await task.promise
      const page = await pdf.getPage(1)
      const w = c.parentElement.clientWidth || 500, vp0 = page.getViewport({ scale: 1 })
      const vp = page.getViewport({ scale: (w * (devicePixelRatio || 1)) / vp0.width })
      c.width = vp.width; c.height = vp.height
      await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise
      await task.destroy()
    } catch (e) { console.error(e) }
  })
}
const ro = new ResizeObserver(() => { clearTimeout(previewTimer); previewTimer = setTimeout(drawPreview, 200) })
ro.observe($('#editor'))

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

// Lagrer dokumentene i arkivet (nye får en rad, åpnede fra arkivet oppdateres).
async function archive(list) {
  for (const d of list) {
    const { archiveId, ...data } = d
    const row = { shipping_no: d.shippingNo.trim(), doc_date: d.date, consignee: d.consignee.split('\n')[0] || '', total: F.docTotal(d), data }
    const q = archiveId ? sb.from('toll_documents').update(row).eq('id', archiveId).select('id').single() : sb.from('toll_documents').insert(row).select('id').single()
    const { data: saved, error } = await q
    if (error) throw error
    d.archiveId = saved.id
  }
}

// Ferdigstiller: tildeler Fortollings NO, lagrer i arkivet, lager PDF, og lærer produktene.
async function finish(list, mode) {
  const msg = $('#dlmsg')
  const miss = list.reduce((n, d) => n + missingList(d).length, 0)
  // Åpne utskriftsvinduet med en gang, ellers blokkerer nettleseren det etter ventetiden.
  const win = mode === 'print' ? window.open('', '_blank') : null
  try {
    msg.textContent = 'Lagrer…'
    const need = list.filter(d => blank(d.shippingNo))
    if (need.length) {
      const first = await takeNumbers(need.length)
      need.forEach((d, i) => { d.shippingNo = String(first + i) })
      const f = $('#d-shippingNo'); if (f && cur >= 0) f.value = docs[cur].shippingNo
      drawPreview()
    }
    let archived = true
    try { await archive(list) } catch (e) { archived = false; console.error(e) }
    const pdf = makePdf(list)
    if (mode === 'print') {
      pdf.autoPrint()
      const url = URL.createObjectURL(pdf.output('blob'))
      if (win) win.location.href = url; else window.open(url, '_blank')
    } else {
      saveBlob(pdf.output('blob'), list.length === 1 ? fileName(list[0]) : 'Tolldokumenter_' + list[0].date.replace(/\./g, '-') + '.pdf')
    }
    let text = (mode === 'print' ? 'Sendt til utskrift' : 'PDF lagret') + (need.length ? ' med Fortollings NO ' + need.map(d => d.shippingNo).join(', ') : '') + '.' +
      (archived ? ' Lagret i arkivet.' : ' Merk: kunne ikke lagre i arkivet.') +
      (miss ? ' Merk: ' + miss + ' felt var tomme og må fylles inn for hånd.' : '')
    if ($('#learn')?.checked) {
      const r = await learn(list)
      if (r.changed) text += ' Produktregisteret er oppdatert (' + r.changed + ' produkt' + (r.changed === 1 ? '' : 'er') + (r.added ? ', ' + r.added + (r.added === 1 ? ' nytt' : ' nye') : '') + ').'
    }
    msg.textContent = text
  } catch (e) {
    if (win) win.close()
    console.error(e)
    msg.textContent = 'Kunne ikke fullføre: ' + errText(e)
  }
}

/* ---------- Arkiv ---------- */
let archiveRows = []
async function loadArchive() {
  $('#amsg').textContent = 'Henter…'
  const { data, error } = await sb.from('toll_documents').select('id, shipping_no, doc_date, consignee, total, created_at').order('created_at', { ascending: false }).limit(1000)
  if (error) { $('#amsg').textContent = 'Kunne ikke hente arkivet: ' + errText(error); return }
  archiveRows = data
  renderArchive()
}
function renderArchive() {
  const q = $('#a-search').value.trim().toLowerCase()
  const rows = archiveRows.filter(r => !q || (r.shipping_no + ' ' + r.consignee).toLowerCase().includes(q))
  $('#atable tbody').replaceChildren(...rows.map(r => el('tr', { class: 'row', onclick: () => openArchived(r.id) },
    el('td', {}, r.shipping_no || '–'), el('td', {}, r.doc_date), el('td', {}, r.consignee || '–'),
    el('td', { class: 'num' }, r.total == null ? '–' : Number(r.total).toFixed(2)),
    el('td', {},
      el('button', { class: 'sm', onclick: e => { e.stopPropagation(); downloadArchived(r.id) } }, 'PDF'),
      el('button', { class: 'x', title: 'Slett', 'aria-label': 'Slett ' + (r.shipping_no || r.consignee), onclick: e => { e.stopPropagation(); deleteArchived(r) } }, '✕')))))
  $('#amsg').textContent = archiveRows.length ? (rows.length === archiveRows.length ? archiveRows.length + ' dokumenter.' : rows.length + ' av ' + archiveRows.length + ' dokumenter.') : 'Arkivet er tomt. Dokumenter havner her når de lastes ned eller skrives ut.'
}
$('#a-search').addEventListener('input', renderArchive)
async function getArchived(id) {
  const { data, error } = await sb.from('toll_documents').select('id, data').eq('id', id).single()
  if (error) { $('#amsg').textContent = 'Kunne ikke hente dokumentet: ' + errText(error); return null }
  return { ...newDoc(), ...data.data, archiveId: data.id }
}
async function openArchived(id) {
  const d = await getArchived(id); if (!d) return
  const i = docs.findIndex(x => x.archiveId === id)
  if (i >= 0) docs[i] = d; else docs.push(d)
  cur = i >= 0 ? i : docs.length - 1
  location.hash = '#lag'; renderDocs(); renderEditor(); status('')
}
async function downloadArchived(id) {
  const d = await getArchived(id); if (d) saveBlob(makePdf([d]).output('blob'), fileName(d))
}
async function deleteArchived(r) {
  if (!confirm('Slette tolldokument ' + (r.shipping_no || '') + ' til ' + (r.consignee || 'ukjent mottaker') + ' fra arkivet?')) return
  const { error } = await sb.from('toll_documents').delete().eq('id', r.id)
  if (error) { $('#amsg').textContent = 'Kunne ikke slette: ' + errText(error); return }
  docs.forEach(d => { if (d.archiveId === r.id) delete d.archiveId })
  loadArchive()
}

/* ---------- Brukere (administrator) ---------- */
async function loadUsers() {
  const { data, error } = await sb.from('toll_members').select('*').order('created_at')
  if (error) { $('#umsg').textContent = 'Kunne ikke hente brukere: ' + errText(error); return }
  const ROLES = [['pending', 'Venter (ingen tilgang)'], ['user', 'Lager (kan lage tolldokumenter)'], ['admin', 'Administrator']]
  $('#utable tbody').replaceChildren(...data.map(u => el('tr', {},
    el('td', {}, u.full_name || '–', u.user_id === me.id ? ' (deg)' : ''), el('td', {}, u.email),
    el('td', {}, (() => {
      const s = el('select', { 'aria-label': 'Rolle for ' + (u.full_name || u.email), disabled: u.user_id === me.id }, ROLES.map(([v, t]) => el('option', { value: v }, t)))
      s.value = u.role
      s.onchange = async () => {
        const { error } = await sb.from('toll_members').update({ role: s.value }).eq('user_id', u.user_id)
        $('#umsg').textContent = error ? 'Kunne ikke lagre: ' + errText(error) : 'Lagret.'
      }
      return s
    })()))))
  $('#umsg').textContent = data.some(u => u.role === 'pending') ? 'Brukere som venter, får tilgang når du velger en rolle.' : ''
}

/* ---------- Opplasting og lesing ---------- */
const toBase64 = file => new Promise((res, rej) => {
  const r = new FileReader()
  r.onload = () => res(String(r.result).split(',')[1] || '')
  r.onerror = () => rej(r.error)
  r.readAsDataURL(file)
})
const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

async function readInvoice(file) {
  const type = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : '')
  if (!TYPES.includes(type)) { status('Last opp en PDF eller et bilde (JPG, PNG eller WebP).', true); return }
  if (file.size > 30 * 1024 * 1024) { status('Filen er for stor (maks 30 MB).', true); return }
  busy(true); ctl = new AbortController()
  try {
    status('Claude leser fakturaen. Dette tar som regel under ett minutt…')
    const { data: { session } } = await sb.auth.getSession()
    const catalog = products.map(p => ({ id: p.id, artNr: p.art, navn: p.name, aliases: p.aliases || [] }))
    const r = await fetch('/api/read-invoice', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session?.access_token || '') },
      body: JSON.stringify({ mediaType: type, data: await toBase64(file), catalog }),
    })
    const res = await r.json().catch(() => ({ error: 'Uventet svar fra serveren (' + r.status + ').' }))
    if (!r.ok) { status(res.error || 'Noe gikk galt under lesingen. Prøv igjen.', true); return }
    const invs = Array.isArray(res.invoices) ? res.invoices : []
    if (!invs.length) { status('Fant ingen faktura i filen. Sjekk at det er riktig fil, eller lag et tomt dokument.', true); return }
    let unknown = 0
    for (const inv of invs) {
      const d = newDoc('Faktura ' + String(inv.invoiceNo || ''))
      d.consignee = (Array.isArray(inv.consignee) ? inv.consignee : String(inv.consignee || '').split('\n')).map(s => String(s).trim()).filter(Boolean).join('\n')
      d.lines = (Array.isArray(inv.lines) ? inv.lines : []).map(l => {
        const [p, how] = matchLine(l)
        if (!p) unknown++
        return {
          qty: l.qty == null ? '' : String(l.qty), art: String(l.artNr || ''), matchedBy: how,
          invoiceName: [l.product, l.size].filter(Boolean).map(String).join(' ').trim(),
          desc: p ? p.name : [l.product, l.size].filter(Boolean).map(String).join(' ').trim() + ';',
          hs: p ? (p.hs || fixed.hs) : fixed.hs, origin: p ? p.origin : '', price: p ? p.price : ''
        }
      })
      docs.push(d)
    }
    cur = docs.length - invs.length
    renderDocs(); renderEditor()
    status('Fant ' + invs.length + (invs.length === 1 ? ' faktura' : ' fakturaer') + '. ' + (unknown === 1 ? '1 produkt er nytt og mangler land og pris. ' : unknown ? unknown + ' produkter er nye og mangler land og pris. ' : '') + 'Sjekk feltene og fyll inn det som er markert.')
  } catch (e) {
    if (e && e.name === 'AbortError') status('Avbrutt.')
    else { console.error(e); status('Noe gikk galt under lesingen. Sjekk nettforbindelsen og prøv igjen.', true) }
  } finally { busy(false); ctl = null; $('#file').value = '' }
}

$('#pick').onclick = () => $('#file').click()
$('#file').onchange = e => { const f = e.target.files[0]; if (f) readInvoice(f) }
$('#stop').onclick = () => ctl && ctl.abort()
$('#blank').onclick = () => { docs.push(newDoc()); cur = docs.length - 1; renderDocs(); renderEditor(); status('') }
const drop = $('#drop')
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over') })
drop.addEventListener('dragleave', () => drop.classList.remove('over'))
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f && !ctl) readInvoice(f) })
