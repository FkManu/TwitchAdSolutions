# Manutenzione di VAFT

[Installazione, diagnostica e test della 68.5.136.2](PROVA-68.5.136.2.md)

## Numerazione indipendente

La prima release dopo `68.5.136.2` sarà `69.0.0`. La prima cifra resta superiore a 68 per consentire a Tampermonkey di riconoscere l’aggiornamento. Da qui in avanti la versione segue le modifiche di questo fork. Cita la base originale e gli eventuali aggiornamenti di ryanbr nelle note di rilascio.

| Modifica | Esempio |
| --- | --- |
| Correzione compatibile | `69.0.0` → `69.0.1` |
| Nuova funzione compatibile | `69.0.1` → `69.1.0` |
| Modifica incompatibile | `69.1.0` → `70.0.0` |

### Prima di pubblicare una release

1. Prepara la modifica su un ramo di lavoro. Conserva `@name`, `@namespace`, `@updateURL` e `@downloadURL`. Mantieni entrambi i percorsi Raw su `main`. Chi usa ancora un URL con hash deve passare una volta al link indicato nel README.
2. Aggiorna [`@version`](https://www.tampermonkey.net/documentation.php?locale=en&q=version) e il messaggio `[FkManu X.Y.Z]` in entrambi i formati. Allinea README, nome dello ZIP e release. Usa il prefisso `v` solo per il tag Git. Il contatore interno `ourTwitchAdSolutionsVersion` gestisce i conflitti tra script e rimane separato.
3. Esegui `node --test vaft/test/playlist.test.cjs`. Prima del nuovo tag esegui anche `node vaft/test/release-version.cjs` dalla radice con i tag aggiornati. Per indicare direttamente l’ultima release pubblicata usa ad esempio `node vaft/test/release-version.cjs v68.5.136.2`. Il controllo rifiuta una versione uguale alla precedente, quindi si usa solo quando si prepara un aggiornamento degli script.
4. Verifica entrambi i formati e pubblica su `main` soltanto quando il codice è pronto. Tampermonkey legge il file sul ramo anche prima della creazione della release GitHub. Le sole modifiche documentali non richiedono un incremento. Per distribuire una correzione che ripristina codice precedente, usa una nuova versione superiore.

## Archivio della versione stabile 68.5.136.1

Il ramo `vaft-ryanbr-smooth` parte da [ryanbr/TwitchAdSolutions, 68.5.136](https://github.com/ryanbr/TwitchAdSolutions/commit/0fbb1a9593b662f32078b5178fc21b171a4ab974), derivato da pixeltris. La licenza MIT originale si trova in LICENSE. Il ramo principale distribuiva i due script standard del [tag v68.5.136.1](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.1). I permalink per il rollback nel [README](../README.md) puntano al commit verificato.

## Prova manuale

1. Disattiva le altre versioni di VAFT e gli altri filtri specifici per Twitch, incluso un eventuale scriptlet uBO. Usa un solo formato.
2. Installa uno dei due formati dal README. Tampermonkey mostra ancora la parola `preview` nel nome della build promossa a stabile. Gli aggiornamenti automatici sono disabilitati.
3. Riapri la live. Cerca `[FkManu 68.5.136.1]` e `hookWorkerFetch (vaft)` in console. Un messaggio `CONFLICT` indica una doppia installazione.
4. Annota qualità, buffer e durata percepita della pausa. Per la diagnosi bastano le righe `Ad detected`, `Backup sequence mismatch`, `timed out`, `Backup search paused`, `backup found in`, `Holding the main stream` e `Finished blocking ads`. Escludi URL, token, cookie e identificativi personali.
5. Per tornare indietro disattiva la 68.5.136.1, riattiva la configurazione precedente e ricarica la scheda.

## Evidenze e interventi

REA 6.10.1 ha ricostruito staticamente i due ingressi standard dopo aver rimosso la prima riga della risorsa uBO. Ha letto due sorgenti e visitato 63.316 nodi AST senza errori di parsing. Il grafo ha copertura parziale. Le funzioni serializzate nel worker richiedono prove dinamiche.

In `vaft.user.js` e `vaft-ublock-origin.js`, `hookWorkerFetch` associa il master alle varianti. `processM3U8` cerca indicatori pubblicitari, valuta il ritorno di segmenti live e, se necessario, prova in ordine le sorgenti alternative. Per ciascuna riusa il master o lo richiede e sceglie la variante tramite `getStreamUrlForResolution`. Se la sorgente contiene ancora pubblicità può conservarla per verifiche successive. Il controllo finale protegge il player dai salti di numerazione. `stripAdSegments` gestisce i segmenti pubblicitari residui. Se nessuna sorgente ha video live compatibile rimangono possibili immagini nere o pause.

Con la 68.5.136 un candidato senza annunci ma numerato troppo avanti o indietro può fermare la ricerca prima del controllo finale. Il rifiuto a quel punto sospende la ricerca ordinaria fino a 20 secondi nella versione standard. Nel test a sequenza 120, i candidati 2 e 300 impedivano entrambi di raggiungere il secondo candidato allineato. In Opera GX la fixture con sequenze 3 e 150 ha riprodotto il rifiuto nei due formati. Il messaggio a monte che attribuisce il blocco a pubblicità su ogni alternativa può comparire anche in questo caso.

- La 68.5.136.1 anticipa il controllo sulle sequenze AVC quando la rimozione è attiva. Usa le soglie originali di dieci segmenti e conserva la verifica finale. La numerazione è una regola prudenziale del progetto, non una prova di sincronizzazione fra playlist HLS.
- Per la ricerca ordinaria si assegnano 2.100 ms per ciclo e al massimo 1.100 ms per richiesta, inclusa la lettura del corpo. Se resta poco tempo, il prossimo ciclo parte dal candidato rinviato. La verifica parallela delle sessioni già trattenute ha un limite separato di 900 ms. Questi limiti possono escludere sorgenti lente. Timer sospesi dal browser e tempo di decodifica possono allungare la pausa.
- `gqlRequest` rimuove le richieste di backup rimaste senza risposta dalla pagina. Il limite del worker copre anche il caso in cui non arrivi il messaggio di risposta.
- `doTwitchPlayerTask` mantiene il refresh di sicurezza. Dopo il refresh usa il recupero graduale quando ci sono più di due e fino a dieci secondi di video davanti alla posizione corrente. Sopra dieci secondi un salto lascia due secondi di margine e verifica l'intervallo scaricato. Il buffer è distinto dalla latenza rispetto alla trasmissione.
- Il tag include anche gli script di test 715.0.97.1. Il ramo principale contiene solo i due formati standard di VAFT.

## Riproduzione

Sul ramo principale, con Node 24, eseguire `node --test vaft/test/playlist.test.cjs` per verificare entrambi i formati standard. Per riprodurre le tre suite complete sul tag `v68.5.136.1`, eseguire `node tests/test.js`, `node tests/test-shipped.js` e `node --test vaft/test/playlist.test.cjs`. I test nuovi eseguono il codice del worker con playlist sintetiche, rete simulata e risposte della pagina controllate. La suite a monte verifica anche la parità fra i quattro ingressi. I file JavaScript usano LF per il parser dei test.

Per il laboratorio impostare `VAFT_LAB_PLAYWRIGHT` al modulo Playwright, `VAFT_LAB_FFMPEG` all'eseguibile FFmpeg, `VAFT_LAB_ENGINES=chromium`, `VAFT_LAB_EDGE` all'eseguibile di Opera GX e `VAFT_LAB_OUTPUT` a una nuova cartella. Avviare `node vaft/test/playback-lab.cjs`. Per il confronto impostare anche `VAFT_SOURCES` alla cartella vaft della versione originale. Usare una cartella di output diversa a ogni confronto.

Il laboratorio avvia il browser con profilo isolato, carica direttamente lo script, intercetta la rete e genera segmenti audio e video con FFmpeg. Il player MediaSource è simulato. Il tempo di selezione parte dalla richiesta della playlist pubblicitaria e usa master già disponibili. Il primo fotogramma dopo il refresh si misura dall'inizio dei tre controlli di rientro ravvicinati. Gli eventi di attesa, stallo e arretramento vengono contati durante sette secondi di osservazione dopo il riavvio. Il test lento usa CPU rallentata di quattro volte, ritardi variabili, prima sorgente ferma e passaggio 1080p → 360p → 1080p.

I test non misurano il comportamento delle estensioni installate, l'intervallo fra richieste di Twitch o la disponibilità reale di sorgenti pulite. Per HEVC e AV1 restano i controlli di compatibilità a monte.

## Risultati del 13 dicembre 2026

Le tre suite Node hanno superato 85, 1.816 e 45 verifiche. La suite da 85 usa anche copie locali di funzioni. La suite da 1.816 carica i file distribuiti. Le 45 verifiche aggiuntive includono timeout, salto della prima sorgente incompatibile, ricerca a cache vuota e intervalli discontinui.

| Caso Opera GX, due formati | Selezione | Primo fotogramma dopo il refresh |
| --- | --- | --- |
| Prima sorgente adatta a 360p | 10 ms | 373–433 ms |
| Seconda sorgente allineata a 360p | 87–101 ms | 422–444 ms |
| Seconda sorgente allineata a 1080p | 94–95 ms | 861–893 ms |
| Sorgente bloccata e CPU rallentata | 1.283 ms | 1.703 ms |

In tutti gli otto casi il laboratorio ha osservato un refresh e nessun evento di attesa, stallo o arretramento nei sette secondi successivi alla ripartenza. Con il codice originale e la prima sorgente adatta a 360p si è verificata un'attesa in entrambi i formati. I file allegati al pacchetto riportano le quattro prove di controllo e le otto finali.
