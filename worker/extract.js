// Leser en faktura (PDF eller bilde) med Claude og returnerer strukturerte data.
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'

const InvoiceSchema = z.object({
  invoices: z.array(
    z.object({
      invoiceNo: z.string(),
      invoiceDate: z.string(),
      consignee: z.array(z.string()),
      lines: z.array(
        z.object({
          artNr: z.string(),
          product: z.string(),
          size: z.string(),
          qty: z.number().nullable(),
          invoicePrice: z.number().nullable(),
          catalogId: z.string().nullable(),
        })
      ),
    })
  ),
})

function prompt(catalog) {
  return `Du hjelper et lager med å lage tolldokumenter (commercial invoice) for eksport fra Norge til Sverige.
Vedlagt er én fil som lageret har lastet opp. Den kan inneholde én eller flere fakturaer fra Immitec, og kan også ha sider som ikke er fakturaer (for eksempel ferdige tolldokumenter med overskriften "Invoice / Shipping no."). Hopp over sider som ikke er fakturaer.

For hver faktura (en side med "Faktura", "Nr" og "Datum"), hent ut:
- invoiceNo: fakturanummeret.
- invoiceDate: datoen slik den står.
- consignee: varemottakeren som en liste med linjer, hentet fra "Leveransadress" (leveringsadressen, ikke fakturaadressen): firmanavn, gateadresse, postnummer og sted, land. Skriv svensk postnummer uten mellomrom (147 43 TUMBA blir 14743 TUMBA). Hvis "Meddelande" nevner en kontaktperson med telefonnummer for leveransen, legg til "C/o <navn>" rett etter firmanavnet og "Tel <telefonnummer>" rett før landet.
- lines: hver varelinje (ikke frakt, porto eller moms) med artNr (Artikelnummer), product (Produkt), size (Egenskaper), qty (Antal), invoicePrice (Pris) og catalogId.

catalogId er id-en til produktet i produktregisteret under som linjen gjelder. Sammenlign artikkelnummer, navn og tidligere brukte fakturanavn (aliases). Vær streng: "Immiflex Kids" er ikke det samme som "Immiflex" eller "ImmiFlex Complete", og ulik pakningsstørrelse er ulike produkter. Sett null hvis du ikke er sikker.

Produktregister:
${JSON.stringify(catalog)}

Gjett aldri. Er et felt uleselig, bruk tom streng eller null.`
}

export class UserError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export async function readInvoice({ apiKey, baseURL, model, mediaType, data, catalog }) {
  const client = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}) })
  const file = mediaType === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: mediaType, data } }

  let response
  try {
    response = await client.beta.messages.parse({
      model,
      max_tokens: 16000,
      // Hvis modellen avslår forespørselen, prøver API-et automatisk en annen modell.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(InvoiceSchema) },
      messages: [{ role: 'user', content: [file, { type: 'text', text: prompt(catalog) }] }],
    })
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new UserError(500, 'API-nøkkelen til Claude er ugyldig. Sjekk ANTHROPIC_API_KEY i Cloudflare.')
    if (e instanceof Anthropic.RateLimitError) throw new UserError(429, 'Claude er opptatt. Vent litt og prøv igjen.')
    if (e instanceof Anthropic.BadRequestError) throw new UserError(400, 'Claude kunne ikke lese filen. Sjekk at det er en gyldig PDF eller et bilde (PDF-er med passord kan ikke leses).')
    if (e instanceof Anthropic.APIError) throw new UserError(502, 'Kunne ikke nå Claude akkurat nå. Prøv igjen.')
    throw e
  }
  if (response.stop_reason === 'refusal') throw new UserError(422, 'Claude kunne ikke lese denne filen.')
  if (!response.parsed_output) throw new UserError(502, 'Svaret fra Claude kunne ikke tolkes. Prøv igjen.')
  return response.parsed_output.invoices
}
