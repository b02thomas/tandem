// Use the actual menu-bar renderer with the workspace amber LED palette.
function renderGlobe(canvas, state, mode, dt) {
  const ctx = canvas.getContext('2d')
  const palette = ['', '#965a14', '#f5a524', '#ffc85a', '#ffecbe']
  const unit = canvas.width / 30
  const grid = new Uint8Array(900)
  state.mode = mode
  state.dt = dt
  state.t = (state.t || 0) + dt
  window.Jarvis.jarvis.body({
    L: 4, th: () => 0,
    put(x,y,level) {
      const i = Math.floor(y)*30 + Math.floor(x)
      grid[i] = Math.max(grid[i], level)
    }
  }, 15, 15, 11.1, state)
  ctx.clearRect(0,0,canvas.width,canvas.height)
  grid.forEach((v,i) => {
    if (!v) return
    ctx.fillStyle = palette[v]
    ctx.fillRect((i%30+.1)*unit, (Math.floor(i/30)+.1)*unit, .8*unit, .8*unit)
  })
}
renderGlobe(document.querySelector('.mini'), {}, 'idle', 0)

const el = id => document.getElementById(id)
const show = (id, value) => { el(id).textContent = value }
const click = (id, fn) => { el(id).onclick = fn }
function choose(id, fn) {
  const buttons = [...el(id).children]
  buttons.forEach((button, index) => {
    button.onclick = () => {
      buttons.forEach(b => b.setAttribute('aria-pressed', b === button))
      fn(index)
    }
  })
  buttons[0].click()
}

if (el('host')) {
  choose('host', i => {
    show('actual', ['Menüleiste und Brain laufen weiter, solange der Mac wach ist.', 'Brain und Senses enden mit der App. Gespeicherte Daten bleiben.', 'Kein lokaler Prozess läuft.'][i])
    show('target', 'Server und Mailabruf laufen weiter. ' + (i === 0 ? 'Der lokale Helfer kann nach Freigabe zugreifen.' : 'Lokaler Bildschirm und Mikrofon sind offline.'))
  })
}

if (el('wake')) {
  const canvas = document.querySelector('.globe')
  const ctx = canvas.getContext('2d')
  let active = false, sharing = false, pointing = false
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches
  let frame
  const state = { spin: 0 }
  function draw() {
    renderGlobe(canvas, state, pointing ? 'execute' : active ? 'listen' : 'idle', paused ? 0 : 1/60)
    if (pointing) {
      ctx.fillStyle = '#091817'
      ctx.fillRect(70,255,460,90)
      ctx.strokeStyle = '#ffae73'
      ctx.lineWidth = 4
      ctx.strokeRect(70,255,460,90)
      ctx.fillStyle = 'white'
      ctx.font = '32px system-ui'
      ctx.fillText('14:00   Projektgespräch',120,310)
    }
    if (!paused) {
      frame = requestAnimationFrame(draw)
    }
  }
  function refresh() {
    cancelAnimationFrame(frame)
    show('pause', paused ? 'Animation starten' : 'Animation pausieren')
    draw()
  }
  click('pause', () => { paused = !paused; refresh() })
  function voice(message) {
    show('voice', message)
    show('share', sharing ? 'Freigabe beenden' : 'Kalender teilen')
    el('share').disabled = !active
    el('point').disabled = !sharing
    refresh()
  }
  for (const id of ['wake','master']) click(id, () => {
    active = true
    sharing = pointing = false
    voice(el(id).textContent + ' · Ich höre zu. Kein Bild geteilt.')
  })
  click('share', () => {
    sharing = !sharing
    pointing = false
    voice(sharing ? 'Live · Nur Kalender sichtbar' : 'Live · Freigabe beendet')
  })
  click('point', () => { pointing = true; voice('Kalender · Termin markiert. Keine Änderung.') })
  click('stop', () => {
    active = sharing = pointing = false
    voice('Bereit · Nur lokale Aktivierung')
  })
  el('stop').click()
  document.addEventListener('keydown', e => { if (e.key === 'Escape') el('stop').click() })

  let step = 0, run = 0
  function job(n) {
    step = n
    const label = ['Noch kein Auftrag','Läuft · Prüft Importprotokoll','Wartet · Test mit lokalen Beispieldaten erlauben?', 'Fertig · Datumsfilter schließt den Termin aus. Keine Dateien geändert.', 'Gestoppt · Keine weitere Ausführung.']
    show('job', (n ? 'kalender/ · Run ' + run + '\n' : '') + label[n])
    el('spawn').disabled = el('cancel').disabled = false
    el('spawn').disabled = n === 1 || n === 2
    el('cancel').disabled = el('next').disabled = !el('spawn').disabled
    show('next', n === 2 ? 'Test erlauben' : 'Nächster Schritt')
  }
  click('spawn', () => { run++; job(1) })
  click('next', event => {
    if (event.detail <= 1) job(step + 1)
  })
  click('cancel', () => job(4))
  job(0)
}

if (el('letters')) {
  const routes = [
    ['Nur ablegen','Bekannter Lieferant und passende Belegnummer. Original behalten.','PDF → Finanzen/2026/12/Studio-Nord.pdf'],
    ['Zur Kenntnis','Kein Termin und keine Frage.','Im Posteingang belassen'],
    ['Aufgabe anlegen','Eine interne Prüfung ist bis Freitag fällig.','Aufgabe → Einkauf / Angebot vergleichen'],
    ['Entwurf vorbereiten','Lea fragt nach dem Termin. Erst nach Kalenderprüfung zusagen.','Entwurf → „Hallo Lea, ich prüfe den Termin und melde mich.“'],
    ['Manuell prüfen','Neue Zahlungsdaten erfordern eine unabhängige Rückfrage.','Prüfliste → Keine Änderung der Bankdaten']
  ]
  let selected
  const decisions = new Map()
  function render() {
    const [title, reason, action] = routes[selected]
    show('route', title)
    show('reason', reason)
    show('result', decisions.get(selected) || action)
    show('count', decisions.size + ' von 5 zugeordnet · 0 versendet')
    el('undo').disabled = !decisions.has(selected)
    el('accept').disabled = el('review').disabled = decisions.has(selected)
  }
  choose('letters', i => { selected = i; render() })
  click('accept', () => { decisions.set(selected, 'Übernommen · ' + routes[selected][2]); render() })
  click('review', () => { decisions.set(selected, 'Wartet auf persönliche Prüfung'); render() })
  click('undo', () => { decisions.delete(selected); render() })
}

if (el('device')) {
  let device = 0, server = 0, mac = true, failed = false
  function render() {
    const online = !failed && (mac || server !== 0)
    show('hint', ['HTTPS · Mikrofon nach Freigabe', 'Nur im Stand · Browser im Vordergrund', 'Kein freigegebener Netzwerkzugang. Privates Telefon verwenden.'][device])
    show('health', online ? 'Heartbeat OK · Queue bereit\nMailabruf aktiv · Mac ' + (mac ? 'verfügbar, Freigabe erforderlich' : 'offline') : 'Heartbeat fehlt · Alarm\nAuftragsstatus unbekannt · Abruf pausiert')
    show('mac', mac ? 'Mac ausschalten' : 'Mac starten')
    show('failure', failed ? 'Störung beheben' : 'Ausfall simulieren')
    el('talk').disabled = !online || device === 2
    show('answer', device === 2 ? 'Kein Zugriff' : online ? 'Bereit für Sprache' : 'Dienst nicht erreichbar')
  }
  choose('device', i => { device = i; render() })
  choose('server', i => { server = i; render() })
  click('mac', () => { mac = !mac; render() })
  click('failure', () => { failed = !failed; render() })
  click('talk', () => show('answer', '„Was ist offen?“\nEine Mail wartet auf Prüfung. ' + (mac ? 'Der Mac ist erreichbar.' : 'Der Mac ist offline.')))
}
