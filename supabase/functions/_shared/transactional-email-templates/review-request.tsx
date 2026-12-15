import * as React from 'npm:react@18.3.1'
import { Body, Container, Head, Heading, Html, Preview, Section, Text } from 'npm:@react-email/components@0.0.22'
import type { TemplateEntry } from './registry.ts'

/**
 * Invitación a dejar una reseña en Trustpilot, UNA vez por cliente, 7 días después de la compra.
 * Reglas de Trustpilot: se invita a TODOS los compradores (no solo a los contentos), sin pedir estrellas ni ofrecer nada a cambio.
 * Idioma: el del público del producto comprado (es · en · it), igual que el resto de correos posventa.
 */
interface Props {
  customerName?: string
  productName?: string
  reviewUrl?: string
  lang?: 'es' | 'en' | 'it'
}

const REVIEW_URL = {
  es: 'https://es.trustpilot.com/evaluate/ilinguerelax.com',
  en: 'https://www.trustpilot.com/evaluate/ilinguerelax.com',
  it: 'https://it.trustpilot.com/evaluate/ilinguerelax.com',
} as const

const COPY = {
  es: {
    htmlLang: 'es',
    preview: '¿Qué te pareció? Tu opinión sincera ayuda a otras personas',
    h1: '¿Qué te pareció tu compra?',
    hello: (n?: string) => `Hola${n ? ` ${n}` : ''},`,
    body1: (s?: string) =>
      `Ya pasó una semana desde que recibiste ${s || 'tu material'}. Si ya lo usaste, nos ayudaría mucho conocer tu experiencia.`,
    body2: 'Cuéntanos con sinceridad cómo te fue, sea bueno o mejorable. Las opiniones de personas reales ayudan a otras a decidir, y a nosotros a mejorar.',
    cta: 'Dejar mi opinión en Trustpilot',
    help: 'Si tuviste algún problema con tu compra, responde este correo o escríbenos por WhatsApp y lo resolvemos.',
    thanks: 'Gracias por aprender con iLingue Relax.',
    subject: (s?: string) => `¿Qué te pareció ${s || 'tu compra'}?`,
  },
  en: {
    htmlLang: 'en',
    preview: 'How was it? Your honest opinion helps other people',
    h1: 'How was your purchase?',
    hello: (n?: string) => `Hi${n ? ` ${n}` : ''},`,
    body1: (s?: string) =>
      `It has been a week since you received ${s || 'your material'}. If you have already used it, we would really like to hear about your experience.`,
    body2: 'Tell us honestly how it went, good or not so good. Reviews from real people help others decide, and help us improve.',
    cta: 'Share my opinion on Trustpilot',
    help: 'If you had any problem with your purchase, reply to this email or message us on WhatsApp and we will fix it.',
    thanks: 'Thank you for learning with iLingue Relax.',
    subject: (s?: string) => `How was ${s || 'your purchase'}?`,
  },
  it: {
    htmlLang: 'it',
    preview: 'Com\'è andata? La tua opinione sincera aiuta altre persone',
    h1: 'Cosa ne pensi del tuo acquisto?',
    hello: (n?: string) => `Ciao${n ? ` ${n}` : ''},`,
    body1: (s?: string) =>
      `È passata una settimana da quando hai ricevuto ${s || 'il tuo materiale'}. Se l'hai già usato, ci farebbe molto piacere conoscere la tua esperienza.`,
    body2: 'Raccontaci con sincerità com\'è andata, bene o meno bene. Le opinioni di persone reali aiutano gli altri a decidere e noi a migliorare.',
    cta: 'Lascia la mia opinione su Trustpilot',
    help: 'Se hai avuto qualche problema con il tuo acquisto, rispondi a questa email o scrivici su WhatsApp e lo risolviamo.',
    thanks: 'Grazie per imparare con iLingue Relax.',
    subject: (s?: string) => `Cosa ne pensi di ${s || 'il tuo acquisto'}?`,
  },
} as const

const Email = ({ customerName, productName, reviewUrl, lang }: Props) => {
  const l = lang === 'en' ? 'en' : lang === 'it' ? 'it' : 'es'
  const c = COPY[l]
  const href = reviewUrl || REVIEW_URL[l]
  return (
    <Html lang={c.htmlLang} dir="ltr">
      <Head />
      <Preview>{c.preview}</Preview>
      <Body style={main}>
        <Container style={container}>
          <Section style={header}>
            <Text style={brand}>iLingue Relax</Text>
            <Heading style={h1}>{c.h1}</Heading>
          </Section>
          <Text style={p}>{c.hello(customerName)}</Text>
          <Text style={p}>{c.body1(productName)}</Text>
          <Text style={p}>{c.body2}</Text>
          <Section style={{ textAlign: 'center' as const, margin: '20px 0' }}>
            <a href={href} style={btn}>{c.cta}</a>
          </Section>
          <Text style={p}>{c.help}</Text>
          <Text style={p}>{c.thanks}</Text>
          <Text style={footer}>hola@ilinguerelax.com · www.ilinguerelax.com</Text>
        </Container>
      </Body>
    </Html>
  )
}

export const template = {
  component: Email,
  subject: (d: Props) => COPY[d.lang === 'en' ? 'en' : d.lang === 'it' ? 'it' : 'es'].subject(d.productName),
  displayName: 'Invitación a reseña en Trustpilot (cliente)',
  previewData: {
    customerName: 'María',
    productName: 'Patrones Especiales en Inglés',
    lang: 'es',
  },
} satisfies TemplateEntry

const main = { backgroundColor: '#ffffff', fontFamily: 'Arial, sans-serif', margin: 0, padding: 0, color: '#111827' }
const container = { maxWidth: '600px', margin: '0 auto', padding: '32px 24px' }
const header = { borderBottom: '2px solid #0d9488', paddingBottom: '12px', marginBottom: '20px', textAlign: 'center' as const }
const brand = { margin: 0, fontSize: '12px', color: '#0d9488', letterSpacing: '2px', fontWeight: 'bold' as const }
const h1 = { fontSize: '22px', color: '#111827', margin: '8px 0 4px' }
const p = { fontSize: '15px', lineHeight: '1.6', color: '#374151', margin: '0 0 12px' }
const btn = { display: 'inline-block', backgroundColor: '#0d9488', color: '#ffffff', textDecoration: 'none', padding: '12px 26px', borderRadius: '10px', fontWeight: 'bold' as const, fontSize: '15px' }
const footer = { textAlign: 'center' as const, color: '#9ca3af', fontSize: '12px', margin: '16px 0 0' }
