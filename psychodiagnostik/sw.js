// Offline-Unterstützung für „Befund lernen“: hält die App-Datei (bei der geschützten Version verschlüsselt) auf dem Gerät vor.
// Mit Netz wird die aktuelle Version geladen, ohne Netz (oder bei zu langsamem Netz) die zuletzt gespeicherte.
const CACHE = "psychodiagnostik-v2";
const CORE = ["./", "./index.html"];
// Seitenaufrufe werden ohne Abfrageteil abgelegt, gesucht und abgerufen (Paket entsperren-schneller): Ein früherer Fehler der Sperrseite
// hat Adressen wie ./?username=…&password=… erzeugt; solche Einträge lieferten über ignoreSearch dauerhaft eine alte Fassung, und das
// Passwort stand im Cache-Speicher. Der Server wertet den Abfrageteil nicht aus; die Seite sieht ihn weiter in location.
const ohneAbfrage = u => { const x = new URL(u); x.search = ""; x.hash = ""; return x.href; };
self.addEventListener("install", e => {
  // „./“ einmal laden und unter beiden Adressen ablegen (vorher zweimal die ganze Datei).
  e.waitUntil(caches.open(CACHE).then(c => fetch("./", {cache: "no-store"}).then(r => r.ok ? Promise.all(CORE.map(u => c.put(u, ohneUmleitung(r.clone())))) : null))
    .catch(() => null).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  // Nur ältere Fassungen des eigenen Caches löschen: mehrere Apps (Psyntax, Psychodiagnostik) teilen sich die Domain und damit den Cache-Speicher.
  // Mit dem Wechsel auf -v2 (content/produkte.py) verschwinden so auch die alten Einträge mit Passwort in der Adresse.
  const FAM = CACHE.replace(/-v\d+$/, "-v");
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k.startsWith(FAM)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Netz zuerst, mit bedingter Abfrage und Frist (Paket entsperren-schneller):
// - Liegt eine gespeicherte Fassung vor, fragt der Abruf mit If-None-Match/If-Modified-Since nach. Ist nichts neu, antwortet der Server
//   mit 304 ohne Inhalt, und die gespeicherte Fassung öffnet nach einer Rundreise (vorher lud jedes Öffnen die ganze Datei).
// - Ist eine neue Fassung da, wird sie gezeigt, wenn sie binnen WARTE ms vollständig angekommen ist; sonst öffnet die gespeicherte, und
//   der Abruf läuft weiter (waitUntil) und legt die neue für das nächste Öffnen ab. Ebenso, wenn binnen WARTE ms keine Antwort kommt.
//   Auf die ganze neue Fassung wird gewartet, weil die Seite mit gemerktem Schlüssel ohnehin erst mit den vollständigen Daten etwas zeigt.
// - Ohne gespeicherte Fassung geht die Antwort sofort an die Seite, damit sie sich schrittweise aufbaut.
const WARTE = 3000;
// Umgeleitete Antworten werden vor dem Ablegen bereinigt: Eine Navigation weist eine umgeleitete Antwort aus dem Service Worker ab, und
// als gespeicherte Fassung scheiterte danach jedes Öffnen dieser Adresse (Nachprüfung #669, Befund 1).
const ohneUmleitung = r => r.redirected ? new Response(r.body, {status: r.status, statusText: r.statusText, headers: r.headers}) : r;
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  const nav = req.mode === "navigate", key = nav ? ohneAbfrage(req.url) : req.url;
  const offen = caches.open(CACHE);
  const gespeichert = offen.then(c => c.match(key).then(r => r || (nav ? c.match("./").then(x => x || c.match("./index.html")) : undefined))).catch(() => undefined);
  e.respondWith(gespeichert.then(alt => {
    // Kopfzeilen der Anfrage bleiben erhalten (Accept, Range, eigene); die Bedingungen kommen nur hinzu (Nachprüfung #669, Befund 2).
    const h = new Headers(nav ? undefined : req.headers);
    if (alt) { const et = alt.headers.get("ETag"), lm = alt.headers.get("Last-Modified"); if (et) h.set("If-None-Match", et); if (lm) h.set("If-Modified-Since", lm); }
    // no-store: am HTTP-Cache des Browsers vorbei, damit 304 hier ankommt und keine zweite Kopie entsteht.
    const abruf = fetch(nav ? key : req, {cache: "no-store", headers: h, credentials: "same-origin"});
    if (!alt) return abruf.then(res => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(offen.then(c => c.put(key, ohneUmleitung(copy))).catch(() => null)); }
      return nav ? ohneUmleitung(res) : res;
    });
    const netz = abruf.then(res => {  // die vollständig abgelegte neue Fassung, sonst die gespeicherte
      if (res.status === 304 || (nav && !res.ok)) return alt;
      if (!res.ok) return res;
      return offen.then(c => c.put(key, ohneUmleitung(res)).then(() => c.match(key)));
    }).then(r => r || alt, () => alt);
    e.waitUntil(netz);  // Abruf und Ablage dürfen die Antwort überdauern
    return Promise.race([netz, new Promise(r => setTimeout(() => r(alt), WARTE))]);
  }));
});
