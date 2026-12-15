# VAFT 68.5.136.2 · aggiornamento del 15 dicembre 2026

Questa build mantiene il blocco se tutte le sorgenti contengono pubblicità. In quel caso si può vedere una pausa anche lunga. La [versione precedente 68.5.136.1](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.1) resta disponibile per tornare indietro.

## Come provarla

1. Salva una copia della versione precedente. Usa un solo formato alla volta e disattiva eventuali altre regole VAFT per Twitch.
2. Per [Tampermonkey](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft.user.js) apri il link con l’estensione installata e conferma l’aggiornamento. Mantieni attivi i controlli automatici. La 68.5.136.1 li disabilitava, quindi richiede questo passaggio manuale.
3. Per uBlock Origin completo imposta `userResourcesLocation` a [questa URL Raw](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft-ublock-origin.js) mantenendo eventuali altre risorse e la regola `twitch.tv##+js(twitch-videoad)`. Applica, disattiva e riattiva uBO. Il vecchio permalink con hash continua a restituire la versione precedente. La nuova URL segue il ramo main. I tempi di ricaricamento dipendono dalla cache dell’estensione.
4. Riapri la live e verifica in console `[FkManu 68.5.136.2]` e `hookWorkerFetch (vaft)`. Se vedi `CONFLICT`, controlla le doppie installazioni. Gli aggiornamenti automatici dello userscript sono disattivati.
5. Durante la prova lascia la qualità abituale, anche Auto. Per un confronto ripeti a 360p fissi e alla qualità originale. Annota browser, qualità, ora di inizio e fine dello stop percepito e se l’audio continua. Condividi solo le righe diagnostiche necessarie, omettendo URL, cookie, token e identificativi.

## Cosa cambia

Nei due script `processM3U8` accorpa richieste identiche della stessa variante e impedisce che una risposta lenta ripristini un vecchio annuncio sopra la live. In `processMediaPoll` il percorso AVC standard considera fino a sette profili più autoplay, che può scendere a 360p. Sono candidati, senza garanzia di otto flussi diversi. Il percorso di cambio codec HEVC e AV1 resta separato.

- Una risposta lenta può far partire una seconda ricerca dopo 140 ms se l’indirizzo è già noto. La ricerca usa un limite per ogni richiesta e un obiettivo di 2,1 s per ciclo. Quando il tempo residuo è insufficiente, riparte dal candidato rimasto in sospeso. Dopo una playlist pubblicitaria può iniziare a preparare anche la successiva.
- Dopo due risposte valide dello stesso profilo, `prepareReserves` prova a mantenere due alternative. Il worker esegue richieste asincrone sovrapposte, senza scaricare audio e video delle riserve. Apre al massimo due manifest principali aggiuntivi per questo lavoro, con 48 controlli in background per interruzione. Una risposta può essere riutilizzata solo per lo stesso indirizzo, sotto 950 ms e dopo un nuovo controllo di contenuto e sincronizzazione. Una riserva meno recente può avere precedenza per una nuova lettura.
- Se tutte le alternative mostrano annunci, il worker ricontrolla le playlist esistenti in gruppi con al massimo quattro richieste simultanee. La fase rapida dura 25 s. Segue una fase meno frequente con un tetto complessivo di 160 ricontrolli. Per le sorgenti non disponibili c’è un secondo giro dopo una pausa. Il player continua a richiedere la playlist principale. La velocità dipende anche dalla frequenza di queste richieste.
- Per riprendere da una playlist già pubblicitaria serve un segnale di avanzamento. Sono ammessi il ritorno pulito con sequenza esattamente allineata e avanzata rispetto all’annuncio appena osservato oppure due osservazioni pulite in avanzamento. Quando presenti vengono confrontati anche gli orari dei segmenti.
- `monitorPlayerBuffering` chiama `recoverFrozenLive` durante una live su un backup e nei 45 s successivi alla fine dell’annuncio. Con video visibile e attivo, dopo 6 s di posizione ferma oppure 8 s senza nuovi fotogrammi, il controllo può forzare `doTwitchPlayerTask` anche con buffer pieno. Il tempo effettivo dipende dal campionamento. Rispetta pausa, ricerca manuale, rete offline, pagina nascosta e attesa senza live. Usa 15 s di margine dopo un reload e 45 s tra recuperi di emergenza. Il normale refresh di fine annuncio resta separato. In modalità immagine nell’immagine restano le protezioni già presenti.

## Quali messaggi cercare

| Messaggio in console | Significato |
|---|---|
| `Faster cached playlist available` | L’alternativa ha risposto prima della sorgente lenta. |
| `Standby playlist verified` | Una riserva ha superato i controlli in background. |
| `Using verified standby` | Il worker riutilizza una risposta recente. |
| `Search suspended` | Il giro completo è finito. Restano le verifiche limitate e la playlist principale. |
| `Frozen live playhead` o `Frozen live picture` | È stato richiesto il recupero del player. Verifica anche `Reloading Twitch player`. |

## Riscontri e limiti

**Analisi statica.** REA 6.10.1 ha analizzato i quattro file delle versioni 68.5.136.1 e 68.5.137 con zero errori di parsing. Il grafo semantico ha raggiunto il limite di 80.000 nodi. La lettura di `processM3U8` e del controllo di stato in `doTwitchPlayerTask` ha evidenziato due rischi distinti. La ricerca poteva ripartire su profili già falliti. Il controllo del buffer poteva considerare sano un decoder fermo vicino alla live. La [modifica di ryanbr del 15 dicembre](https://github.com/ryanbr/TwitchAdSolutions/commit/387fb5555e2a3d4366a6a9505b57d9f23c19def4) riguarda anche la gestione della sessione. Qui non sono state modificate le credenziali o le preferenze di accesso.

**Osservazione passiva su Twitch.** In nove sessioni ospite sui tre browser, senza VAFT, sono state lette 329 playlist multimediali. Quattro contenevano indicatori pubblicitari. Il nome del bundle del player differiva da una cattura precedente. Playlist più lunghe senza prefetch erano già presenti in esempi di inizio dicembre. Il campione non dimostra un cambiamento generale del formato né permette di attribuire il problema a uno specifico browser. Anche [la discussione upstream](https://github.com/ryanbr/TwitchAdSolutions/issues/339#issuecomment-7696481926) segnala casi con annunci su tutte le alternative.

**Simulazione del worker.** I 1.774 casi usano un orologio virtuale e risposte sintetiche. Includono entrambi i formati, otto posizioni del candidato, interruzioni da 30, 60 e 120 s, cache calda e fredda, tempi di rete variabili e richieste del player ogni 0,975–2,32 s. Il tempo va dalla prima playlist con annunci alla prima risposta live selezionata. Esclude download e decodifica del segmento video. Le combinazioni sono ripetibili e non rappresentano una distribuzione statistica di utenti Twitch.

| Prima disponibilità della live alternativa | Selezioni entro 20 s | Tempo massimo dalla prima richiesta |
|---|---:|---:|
| Entro 18 s inclusi | 1.456 su 1.456 | 19,96 s |
| 18,6 s | 54 su 64 | 21,55 s |
| 19,5 s | 8 su 64 | 21,59 s |
| 30 s o nessuna alternativa | 0 su 190 | 121,5 s |

Se l’unica alternativa era disponibile da subito, il caso più lento ha richiesto 10,29 s. Quando tornava solo dopo 30 s la fase meno frequente poteva aggiungere altra attesa. I risultati non garantiscono interruzioni percepite sotto 20 s.

**Confronto fra versioni.** Nei worker di Chrome, Firefox e Opera GX, con 30 risposte pubblicitarie e 4 live simulate, il numero totale di richieste per ricerca e ricontrollo è sceso da 720 a 48 con HTTP 503, da 48 a 16 con rifiuto HTTP 403 e da 220 a 125 con sole pubblicità. I conteggi comprendono richieste di accesso, manifest principali e playlist delle varianti. Tutti i 36 confronti sono terminati. I 51 test Node coprono anche risposte lente, concorrenti, fuori sequenza e scadute. Il replay di tre registrazioni anonimizzate di dicembre si è concluso in entrambi i formati.

**Browser isolati.** Tutti i 42 casi con MediaSource, video e audio sintetici a 360p o 1080p sono passati su Chrome for Testing, Firefox e Opera GX. La selezione con la prima sorgente bloccata ha richiesto 328–341 ms. Il passaggio a una riserva appena verificata ha richiesto 5–8 ms. Il primo fotogramma dopo il refresh in condizioni di banda limitata è arrivato in 1.657–1.705 ms. Nei sette secondi successivi alla ripartenza non sono stati rilevati stalli, attese o ripetizioni. I test di riproduzione brevi non esercitano i limiti oltre i 20 s, verificati separatamente con l’orologio virtuale. Gli ulteriori 48 casi di recupero hanno eseguito il codice reale fino a `setSrc` con un player simulato. Il motore del browser è reale. Il comportamento interno del lettore Twitch, il CDN, le estensioni installate e la consegna di una pubblicità reale alla nuova build richiedono ancora una prova sul campo.

## Riproduzione dalla radice della repo

Con Node 24, per i test offline usa questi comandi.

```powershell
node --test vaft/test/playlist.test.cjs
node vaft/test/latency.cjs latency.json
node vaft/test/latency.cjs offsets.json --offsets
node vaft/test/replay.cjs vaft/vaft.user.js replay.json
node vaft/test/replay.cjs vaft/vaft-ublock-origin.js replay-ubo.json
```

Per le prove browser servono Playwright con Chrome for Testing e Firefox, l’eseguibile di Opera GX e FFmpeg. Configura `VAFT_LAB_OPERA` con il percorso di Opera GX. Se necessario, indica i percorsi di Playwright e FFmpeg in `VAFT_LAB_PLAYWRIGHT` e `VAFT_LAB_FFMPEG`. L’ultimo comando richiede una cartella con i due script della 68.5.136.1, relativa alla radice.

```powershell
$env:VAFT_LAB_ENGINES='chrome,firefox,opera'
$env:VAFT_LAB_QUALITIES='360,1080'
node vaft/test/playback-lab.cjs
node vaft/test/recovery.cjs recovery.json
node vaft/test/worker-comparison.cjs ../baseline comparison.json
```

Base del progetto [pixeltris/TwitchAdSolutions](https://github.com/pixeltris/TwitchAdSolutions) e [ryanbr/TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions). Licenza MIT inclusa.
