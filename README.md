# DK3 Roster

App per leggere i turni Neos dal PDF **Individual duty plan** di NetLine/Crew,
direttamente sul telefono. Funziona per piloti e assistenti di volo.

**Apri l'app:** https://bolu78.github.io/DK3-Roster/

## Come si usa

1. Apri il link dal telefono e usa **Aggiungi alla schermata Home**
   (Safari: Condividi → Aggiungi alla schermata Home; Chrome: menu → Installa app).
2. In NetLine/Crew esporta/salva il PDF **Individual duty plan**.
3. Nell'app tocca **＋ PDF** e scegli il file.
4. Scegli il ruolo (pilota/assistente) in **Altro → Ruolo e regole**.
5. A ogni nuovo roster importa il PDF nuovo: l'app evidenzia le modifiche.
6. Ogni tanto salva un backup da **Altro → Backup** e conservalo in un posto sicuro.

## Equipaggi da NetLine (facoltativo)

Il PDF riporta solo le sigle dei colleghi. In **Altro → Equipaggi da NetLine**
trovi un segnalibro da creare una volta sola nel browser: aprendo NetLine con
il tuo login e toccando il segnalibro, scarichi un file con gli equipaggi del
mese e lo importi nell'app, così nei voli compaiono i nomi veri. Niente
password date all'app e niente server: il file contiene nomi di colleghi,
tienilo solo per te e non condividerlo. Prima di dare il segnalibro ai
colleghi, verifica la policy aziendale.

## Privacy

- I turni restano **solo sul tuo telefono** (IndexedDB): niente account,
  niente server, niente invio dei roster.
- L'unica funzione che usa internet, oltre ad aggiornare l'app, è il meteo
  opzionale (spento di default): chiede previsioni per coordinate aeroportuali
  e date; il servizio meteo vede anche il tuo indirizzo IP.
- Il backup è un file **in chiaro** con i tuoi turni: tienilo per te.
- L'export famiglia include rotte, orari e hotel delle notti fuori:
  condividilo solo con chi vuoi.

## Avvertenze

I controlli FTL e contratto sono indicazioni calcolate dai PDF importati e
**non sostituiscono** manuale operativo, contratto e comunicazioni aziendali.
Se i totali non coincidono con il PDF o compaiono codici sconosciuti, l'app
lo segnala: in quel caso verifica sempre la fonte ufficiale.

## Sviluppo

HTML/CSS/JS puro, nessun build step. Test: `node --test`.
Non committare mai PDF roster, backup, nomi di colleghi o documenti aziendali.
