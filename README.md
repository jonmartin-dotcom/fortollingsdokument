# Tolldokument fra faktura

Nettside for lageret som lager tolldokument (commercial invoice) for eksport av helsekost fra Norge til Sverige.

- **Lag tolldokument:** last opp fakturaen (PDF eller bilde). Claude leser den og fyller ut varemottaker, antall og produkter. Én PDF kan inneholde flere fakturaer, og hver blir et eget dokument. Felt som mangler (kolli, bruttovekt, ukjente priser) blir oransje. «Last ned PDF» eller «Skriv ut» lager dokumentet i samme layout som før. Stempel og signatur legges på etter utskrift.
- **Fortollings NO:** hvert dokument uten eget nummer får neste nummer i serien automatisk (starter på 2300). Databasen sørger for at to på lageret aldri får samme nummer.
- **Arkiv:** alle ferdige dokumenter lagres. Søk, åpne, endre, last ned på nytt eller slett.
- **Produktregister:** tollnummer, opprinnelsesland og intern pris per produkt. Produktene kjennes igjen på artikkelnummer, på navn fra tidligere fakturaer og til slutt på Claudes forslag. Registeret lærer av hvert ferdige dokument.
- **Faste opplysninger:** avsender, fakturamottaker, leveringsbetingelse, tollkreditt, EORI og neste nummer i serien.
- **Brukere** (kun administrator): gi nye brukere tilgang.

Teknikk: statisk nettside (Vite) og en liten Worker på Cloudflare. Database og innlogging i Supabase, i samme prosjekt som bookingsystemet. Tabellene heter `toll_…` og rører ikke bookingtabellene.

## Kostnad

| Tjeneste | Plan | Pris |
| --- | --- | --- |
| Cloudflare Workers | Free: 100 000 forespørsler per dag | 0 kr |
| Supabase | Free (deles med bookingsystemet) | 0 kr |
| Claude API (lesing av fakturaer) | Betal per bruk | typisk noen øre til et par kroner per faktura |

Claude API er den eneste delen som koster noe. Sett gjerne en månedlig grense i Claude Console under **Settings → Limits**. Uten API-nøkkel virker alt annet, men fakturaer må fylles ut for hånd.

## Oppsett (første gang, ca. 10 minutter)

### 1. Supabase (database)

Bruk det samme prosjektet som bookingsystemet.

1. Åpne **SQL Editor**, lim inn hele [`supabase/migrations/20261207100000_tolldokument.sql`](supabase/migrations/20261207100000_tolldokument.sql) og klikk **Run**. Filen er trygg å kjøre flere ganger.
   - Administratorer i bookingsystemet blir automatisk administratorer her. Finnes ingen, blir den eldste kontoen administrator.
2. Gå til **Authentication → URL Configuration → Redirect URLs → Add URL** og legg inn adressen nettsiden får i steg 2, med `/**` på slutten, for eksempel `https://fortollingsdokument.jonmartin.workers.dev/**`. **Site URL** skal fortsatt være bookingsiden.

### 2. Cloudflare Workers (nettsiden)

Repoet har en ferdig `wrangler.jsonc`, så Cloudflare vet hvordan siden bygges.

1. Gå til **Workers & Pages → Create → Import a repository** og velg dette repoet.
2. Byggeinnstillinger (står normalt riktig av seg selv):
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
3. Klikk **Deploy**. Adressen står under **Settings → Domains & Routes** og slutter på `.workers.dev`.

Supabase-adressen og den offentlige nøkkelen er bygget inn i koden (`src/config.js`), så det trengs ingen variabler for dem.

### 3. Claude (lesing av fakturaer)

1. Lag en konto på [platform.claude.com](https://platform.claude.com), legg inn betalingskort under **Billing**, og lag en nøkkel under **API Keys**.
2. I Cloudflare: åpne Workeren **fortollingsdokument → Settings → Variables and secrets → Add**. Velg type **Secret**, navn `ANTHROPIC_API_KEY`, lim inn nøkkelen og klikk **Deploy**. Bruk den øverste **Variables and secrets** under Settings, ikke den under **Build**: variabler under Build finnes bare mens siden bygges.

Nøkkelen ligger bare i Workeren og sendes aldri til nettleseren. Bare innloggede brukere med tilgang kan bruke den.

### 4. Logg inn

Åpne adressen og logg inn med samme e-post og passord som i bookingsystemet. Nye brukere klikker **Opprett konto** og får tilgang når en administrator gir dem en rolle under **Brukere**. Tilgangen her er separat fra bookingsystemet.

### Eget domene

I Cloudflare: åpne Workeren, **Settings → Domains & Routes → Add → Custom domain**. Legg også det nye domenet til under Redirect URLs i Supabase.

## Utvikling lokalt

```bash
npm install
npx supabase start                 # krever Docker; kjør SQL-filen mot den lokale databasen
cp .env.example .env.local         # lokal Supabase-adresse og nøkkel
cp .dev.vars.example .dev.vars     # ANTHROPIC_API_KEY
npm run preview                    # bygger og kjører siden med Workeren på http://localhost:8787
```

## Filer

| Fil | Innhold |
| --- | --- |
| `index.html`, `src/main.js`, `src/style.css` | Nettsiden |
| `src/form.js` | Tegner tolldokumentet som A4-PDF |
| `src/config.js` | Supabase-adresse og offentlig nøkkel |
| `worker/index.js` | Worker: serverer siden og `/api/read-invoice` |
| `worker/extract.js` | Leser fakturaen med Claude (`claude-opus-5-5`, med automatisk reservemodell hvis forespørselen avslås) |
| `supabase/migrations/` | Tabeller, tilgangsregler og startdata |
| `wrangler.jsonc` | Oppsett for Cloudflare |
