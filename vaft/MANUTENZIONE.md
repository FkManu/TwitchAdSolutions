# Analisi e manutenzione di VAFT

La base è il commit `c51ef2f` di `pixeltris/TwitchAdSolutions`, archiviato il 5 marzo 2026. L'ultima modifica allo scriptlet è `f8f8670`, del 28 febbraio 2026. La licenza e l'attribuzione sono nel file `LICENSE`. [Commit di partenza](https://github.com/pixeltris/TwitchAdSolutions/commit/c51ef2fe8f667f9dc9216eb550924cf0d732ce27) · [Ultima modifica allo scriptlet](https://github.com/pixeltris/TwitchAdSolutions/commit/f8f86706daf90daa534b26bce5b2f01238667d5f)

## Percorso del codice

| Punto di ingresso | Ruolo |
| --- | --- |
| `hookWindowWorker` | Installa un wrapper per `Worker` nella pagina e compone il sorgente eseguito nel worker del player. |
| `hookWorkerFetch` | Intercetta richieste del worker. Distingue le playlist master, che elencano le varianti disponibili, dalle playlist media, che elencano i segmenti. |
| `processM3U8` e `stripAdSegments` | Interpretano la playlist media e gestiscono lo stato pubblicitario e il fallback. |
| `hookFetch` | Osserva le richieste della pagina e sincronizza i metadati di sessione con i worker. |
| `getPlayerAndState`, `monitorPlayerBuffering` e `doTwitchPlayerTask` | Usano internals del player per rilevare stalli, riprendere la riproduzione o ricaricare. |

Lo scriptlet uBlock Origin inizia con l'intestazione della risorsa. Il file `.user.js` ha invece i metadati per il gestore userscript. Il corpo a monte coincide dopo la rimozione delle intestazioni e del controllo iniziale dell'hostname dello scriptlet. Per analizzare la baseline con REA, è stata creata una copia del solo JavaScript senza la prima riga dello scriptlet. La lettura del sorgente e i test eseguiti sul worker generato confermano i percorsi descritti qui. [Sorgente originale](https://github.com/pixeltris/TwitchAdSolutions/blob/c51ef2fe8f667f9dc9216eb550924cf0d732ce27/vaft/vaft-ublock-origin.js)

## Correzione verificata

Il precedente wrapper di `fetch` avviava un'elaborazione asincrona senza collegarne il risultato alla promessa restituita al player. Se il parser generava un errore dopo una risposta HTTP 200, la promessa del player rimaneva in sospeso. Due esempi riprodotti sono un tag `SERVER-TIME` assente e una playlist con una variante priva di `CODECS`. Le specifiche HLS raccomandano `CODECS` per `EXT-X-STREAM-INF`. [RFC 8216, sezione 4.3.4.2](https://www.rfc-editor.org/rfc/rfc8216.html#section-4.3.4.2)

Il wrapper ora attende il risultato del parsing. Se l'elaborazione fallisce, restituisce la risposta originale ancora leggibile. Le varianti con codec sconosciuto restano nella playlist e le nuove mappature master vengono registrate dopo il parsing. I test simulano rete e worker e coprono entrambe le distribuzioni.

## Qualità durante gli annunci

VAFT parte dalla risoluzione e dal frame rate della variante che il player sta chiedendo al worker. Questo vale anche con qualità Auto, perché il worker vede le richieste effettive del player. Se trova una playlist pulita alla qualità corrente, la seleziona subito. Se trova solo una qualità inferiore, la tiene disponibile e cerca di meglio per altri 350 ms, entro il limite totale di 2,5 s. La 360p è uno dei possibili ripieghi.

Per ogni playlist master, `getStreamForResolution` considera le varianti entro risoluzione e frame rate correnti quando questi dati sono disponibili. Scarta le famiglie di codec incompatibili note e ordina le altre varianti per risoluzione, frame rate e banda dichiarata. Il log riporta il profilo e la variante effettivamente scelti, per esempio `Blocking midroll ads (popout, 1920x1080 @ 60 fps)`.

## Aggiornamenti futuri

### Diagnostica

- `[VAFT] page hooks installed` e `hookWorkerFetch (vaft)` riportano la build nel contesto della pagina e in quello del worker del player.
- `Blocking ads` riporta la variante selezionata, la qualità di partenza (`target` e `targetFps`), quanti profili sono stati considerati (`profiles`) e il tempo di selezione (`elapsedMs`). `reason` distingue qualità corrispondente (`matched-quality`), qualità inferiore (`lower-quality`), profilo di ripiego (`fallback-profile`) e playlist originale (`no-usable-variant`).
- `Keeping original playback during ... reason=native-playback` indica che VAFT ha lasciato intatta la riproduzione originale. In questo caso Twitch può mostrare l'annuncio.
- `backup timeline rejected` conta le playlist di riserva escluse perché il loro ultimo segmento è troppo indietro (`behind`) o perché la finestra comincia troppo avanti (`ahead`). `live timeline` mostra l'attesa e il motivo del rientro. Queste righe riportano solo contatori, differenze di tempo e motivi.
- `master cache refresh` indica che VAFT ricostruisce la cache partendo dalla playlist master appena ricevuta. Il controllo usa l'URL già letto dalla playlist, compresi i parametri. Se quel controllo fallisce, il log indica il codice HTTP o il tipo di errore.
- `original playlist returned` distingue playlist master e media e indica se il problema è avvenuto durante lettura (`read`) o elaborazione (`process`). Queste righe evitano URL, token e messaggi grezzi di eccezione.
- Da `37.0.2`, `Finished blocking ads [VAFT] resume=direct` indica che VAFT restituisce la playlist originale e lascia al player la ripresa. Se VAFT aveva attivato una playlist master modificata, ripristina l'originale e richiede una ricarica (`resume=reload reason=modified-master`). `ReloadPlayerAfterAd` può forzare la ricarica per un test (`reason=configured-reload`). Il monitor del buffering continua a intervenire in caso di stallo.
- Nella build diagnostica `37.0.3`, `ad return timeline` confronta l'ultima playlist alternativa inviata al player e la prima playlist live restituita al rientro diretto. Riporta i numeri di sequenza, la sovrapposizione delle finestre (`overlapMs`) e lo spostamento della fine della finestra (`edgeDeltaMs`). Se i timestamp mancano o risultano discontinui, le differenze temporali risultano `unknown`. `ad return playback` osserva l'orologio del video per cinque secondi dopo la richiesta di rientro e riporta salti indietro, seek e attese. I due messaggi riportano misure locali e non includono manifest, URL, token o dati del canale.
- Nella build di prova `37.0.4` il limite per cercare una playlist alternativa è di 2,5 secondi. Una volta trovata una variante senza il marcatore pubblicitario, la ricerca di qualità migliore dispone al massimo di altri 350 ms, entro il limite totale. `deadline=true` indica che VAFT ha interrotto la ricerca e restituito la migliore risposta già disponibile o ripreso la gestione della playlist originale. `ReloadPlayerAfterAd` rimane come opzione di recupero nella configurazione dello script.

Lo stress test `node vaft/test/simulate-throughput.cjs` confronta bitrate costanti su tracce sintetiche di connessione. Simula il download di 15 segmenti di due secondi, già disponibili, con quattro secondi di buffer iniziale. Il modello misura l'effetto della banda sul buffer. La suite delle playlist verifica invece decisioni e annullamento delle richieste con risposte lente o fallite. Il tempo per scaricare un manifest non è una stima del bitrate video sostenibile.

### Ordine delle playlist nella 37.0.5 sperimentale

Il worker numera i poll video prima del fetch. Una risposta più recente può cancellare la ricerca di riserva superata e, per la stessa variante, fornire il risultato corrente anche al poll precedente. Poll sovrapposti con annunci sulla stessa variante condividono una sola ricerca. Una nuova sessione del canale invalida le operazioni rimaste aperte. [xBandaku #17](https://github.com/xBandaku/TwitchAdSolutions/pull/17)

Durante la stessa interruzione il worker può riprovare in anticipo un profilo HD già confermato. La prova legge la variante dalla master in cache e ha al massimo 350 ms all'interno del limite complessivo di 2,5 secondi. Se la riserva rallenta, la ricerca prosegue nell'ordine normale. [Helli24 #33](https://github.com/Helli24/TwitchAdSolutions/pull/33)

### Rientro alla live con la 37.0.7 e la 37.0.8

La 37.0.7 chiede una ricarica del player al primo manifest live valido se durante la pausa è stata usata una playlist alternativa o modificata. Il browser mantiene la pagina aperta. Se la scheda è in secondo piano, la richiesta aspetta che torni in primo piano. Una playlist vuota, terminata o malformata lascia il worker in attesa di una conferma valida.

La 37.0.8 applica lo stesso controllo alle playlist di riserva. Se la prima prova è ancora in corso dopo 450 ms, avvia la seconda, con un massimo di due profili in corso. Una corrispondenza di risoluzione e frame rate interrompe le prove residue. `deadline=true` indica la scadenza del tempo di ricerca o della finestra di miglioramento, anche quando il worker riesce a restituire un ripiego. Il valore `elapsedMs` misura la ricerca nel worker e va letto separatamente dal tempo necessario a presentare il video.

Nella 37.0.9, una scheda in secondo piano può eseguire il rientro già richiesto quando il buffer è sotto un secondo e tre campioni consecutivi mostrano il player fermo. Il recupero richiede che la richiesta appartenga al canale corrente e che il player non sia in pausa. Il log `ad-end player reload: reason=hidden-stall` identifica questo caso.

La 37.0.10 mantiene una riserva pulita quando è disponibile. Nel percorso standard con sostituzione dei segmenti pubblicitari, un ripiego che contiene ancora annunci richiede un ultimo segmento completo marcato come live e privo di `EXT-X-GAP`. Se manca una riserva utilizzabile e anche la playlist originale finisce con segmenti pubblicitari, VAFT lascia intatti i segmenti originali. Se il player è rimasto sul flusso originale per l'intera interruzione, Twitch gestisce il rientro direttamente.

La 37.0.11 usa `EXT-X-PROGRAM-DATE-TIME` e la durata dei segmenti per confrontare finestre con orologi coerenti. I numeri di sequenza appartengono alla rispettiva playlist. Una riserva pulita a qualità inferiore può quindi battere una riserva HD troppo indietro o avanti nel tempo. La tolleranza è la durata del segmento più lungo delle due finestre più 250 ms, con un minimo di 1,5 s e un massimo di 4 s. Il worker continua a rispettare il limite di ricerca di 2,5 s. [RFC HLS](https://www.rfc-editor.org/rfc/rfc8216.html#section-6.3.2)

Una volta selezionata una riserva pulita, VAFT scarta una nuova riserva della stessa variante che arretri di oltre un secondo. Al rientro, se la prima playlist live valida è indietro di oltre un secondo, il worker può restituire l'ultima riserva pulita della stessa variante per i poll ricevuti nei 2 s successivi. Appena il flusso live recupera, il worker restituisce il manifest live e chiede una ricarica. Alla scadenza, il poll successivo può riprendere anche con una finestra in ritardo. Se l'orologio è assente, discontinuo o incoerente, il worker prosegue con il rientro ordinario.

### Laboratorio di riproduzione

Con Node.js 24, FFmpeg con `libx264` e AAC nel PATH e Playwright, esegui dalla radice del repo. Playwright può essere installato anche fuori dal checkout indicando il percorso del modulo con `VAFT_LAB_PLAYWRIGHT`.

```powershell
npx playwright install chromium firefox webkit
node vaft/test/playback-lab.cjs
```

`VAFT_LAB_FFMPEG` seleziona un eseguibile FFmpeg, `VAFT_LAB_EDGE` permette di usare Edge per il caso Chromium e `PLAYWRIGHT_BROWSERS_PATH` indica la cartella dei browser Playwright. `VAFT_LAB_ENGINES` e `VAFT_LAB_QUALITIES` selezionano liste separate da virgole, per esempio `chromium,firefox` e `360,1080`. La cartella indicata da `VAFT_LAB_OUTPUT`, predefinita a `vaft-playback-lab` nella directory temporanea, contiene i segmenti generati e l'ultimo `results.ndjson`. Ogni esecuzione riscrive il log.

Il laboratorio intercetta tutte le richieste HTTP dei browser di prova. Usa il worker VAFT dei due formati, un adattatore che riproduce la chiamata `setSrc` e un elemento video nativo con buffer MSE separati per H.264 e AAC. Confronta 160p, 360p e 480p a 30 fps e 720p e 1080p a 60 fps. Il caso con banda più ristretta alterna limiti di 4,2–7,1 Mbps per risorsa, aggiunge latenza, impone un passaggio 1080p → 360p → 1080p e, su Chromium, un rallentamento CPU di 4×. Il primo profilo resta volutamente in sospeso per oltre tre secondi. Nel controllo diretto, audio e video hanno un buco relativo di circa tre secondi e il test richiede che questo provochi un'attesa effettiva.

Il log registra il tempo di selezione, la risoluzione decodificata durante la pausa, il tempo dal primo poll live al primo fotogramma presentato, il numero di ricariche, l'avanzamento, eventuali attese e salti all'indietro e gli intervalli nei due buffer. Il caso ottiene `passed` se la riserva è pronta entro due secondi, il rientro usa una sola ricarica, il primo fotogramma arriva entro tre secondi e audio e video coprono i sette secondi osservati senza attese o salti visibili nei timestamp. Le prove misurano il comportamento del browser sui segmenti sintetici. Il modello di banda simula i trasferimenti per risorsa e il test di continuità dei buffer non misura il sincronismo labiale. Il laboratorio può segnare `unsupported` se un browser non espone le API di misurazione o il supporto ai codec richiesti.

Il caso `background` a 360p simula una scheda nascosta e lascia esaurire il buffer reale prima di attendere la ricarica. Ammette fino a 6,5 secondi per includere il tempo necessario al monitor per confermare lo stallo. Su Opera GX in modalità headless, i callback dei fotogrammi possono arrivare circa una volta al secondo. Il log conserva sia i callback sia i contatori video del browser, così la frequenza dei callback non viene scambiata per uno stallo.

Il caso `native` a 360p invia al worker due playlist contrassegnate come pubblicitarie e popolate solo da segmenti pubblicitari. Il worker deve restituire la playlist originale e i byte dei segmenti devono attraversare gli stessi hook usati per le playlist. Il player deve continuare a riprodurre alla stessa risoluzione e tornare alla live senza ricarica.

Il caso `timeline` propone una riserva 1080p indietro di tre secondi e una riserva 360p allineata. Al rientro, la playlist live esce prima due volte con una finestra indietro di due secondi. Il test richiede che il video continui ad avanzare senza ricariche durante l'attesa e che il player torni a 1080p con una sola ricarica dopo l'arrivo della finestra aggiornata. Con `VAFT_LAB_MODES=timeline` e `VAFT_LAB_QUALITIES=360,1080` puoi eseguire questo caso da solo.

#### Risultati della 37.0.8 su Windows

| Prova | Selezione riserva | Primo fotogramma dopo il rientro |
| --- | --- | --- |
| Edge e Firefox, 20 casi con qualità invariata | 535–558 ms | 317–898 ms |
| Edge e Firefox, 4 casi con banda variabile e ripiego | 990–1005 ms | 1673–1690 ms |

Tutti i 24 casi hanno usato una sola ricarica e sono avanzati per almeno 6,89 s nella finestra di sette secondi. Il log riporta zero attese, stalli o salti all'indietro e la copertura di entrambi i buffer lungo la riproduzione osservata. Con rientro diretto entrambe le sessioni di controllo si sono fermate vicino al secondo 6 dopo circa 1,3 s di avanzamento, mentre il buffer video arrivava fino al secondo 19 e quello audio riprendeva al secondo 9.

Lo stesso test di ingresso a 360p con la 37.0.7 ha considerato un solo profilo ed esaurito i 2,5 s prima di poter selezionare la riserva, in entrambi i formati. I test delle playlist sono 86, tutti passati. La build WebKit di Playwright su Windows ha restituito `unsupported` per il percorso H.264/AAC del laboratorio.

Con la 37.0.9, Opera GX 140 e Edge hanno passato sette casi ciascuno, con entrambi i formati a 360p e 1080p, banda variabile e rientro simulato in secondo piano. Nel caso in secondo piano, Opera GX ha mostrato il primo fotogramma live dopo 4,2 secondi dal primo poll live, includendo il tempo necessario al buffer per esaurirsi e al monitor per rilevare lo stallo. I test delle playlist sono saliti a 88, tutti passati.

Con la 37.0.10, entrambi i formati hanno passato il nuovo caso `native` su Opera GX ed Edge. Il player è avanzato di 6,96 secondi nella finestra osservata di sette secondi, senza ricariche o attese. I 94 test delle playlist includono una riserva che termina con un annuncio, una riserva mista utilizzabile e una riserva pulita senza titoli nei segmenti.

### Flusso di prova e rilascio

1. Registra il sintomo e la versione in uso. Se mancano i messaggi del worker, parti dall'iniezione dello script. Se manca una qualità o una playlist si blocca, parti dal ramo master. Se il player resta in buffering a playlist valida, parti dal monitor del player.
2. Riproduci il problema con una fixture sintetica. Aggiorna i due formati VAFT e controlla dalla radice del repo con Node.js 24.

   ```powershell
   node --test vaft/test/playlist.test.cjs
   ```

3. Apri una pull request nel fork `FkManu/TwitchAdSolutions`. Il workflow `VAFT offline tests` esegue i controlli delle playlist in GitHub Actions. Verifica anche l'iniezione e la riproduzione in un profilo browser di prova prima del merge.
4. Allinea `@version` e il valore di `vaftBuild` in entrambi i file. Dopo i controlli, crea manualmente una bozza di release GitHub per il tag corrispondente, per esempio `v37.0.1`, e verifica che punti al commit collaudato. Aggiungi alle note i link Raw fissati a quel commit per entrambi gli script. Lo userscript usa `@downloadURL none` per mantenere il passaggio alla versione successiva manuale. [Release di GitHub](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)

Per collaudare un annuncio su Twitch, annota versione, browser, qualità Auto o manuale e le righe `Blocking`, `Finished blocking ads`, `ad return timeline` ed eventuali `buffering recovery`. Indica anche il momento in cui l'immagine torna a muoversi o si ripete. Bastano le righe di diagnostica VAFT, senza manifest, URL dei segmenti o token.
