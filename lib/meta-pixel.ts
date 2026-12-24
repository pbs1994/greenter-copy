/**
 * Meta Pixel (navigateur). Le script n'est chargé qu'après acceptation de la
 * catégorie « marketing » du bandeau cookies : c'est CookieBanner qui appelle
 * `setMetaConsent()`. Le pendant serveur est dans lib/meta-capi.ts ; les deux
 * envois partagent le même `eventId` pour que Meta les déduplique.
 */

export const META_PIXEL_ID = '1160836866872660'

type EventName = 'ViewContent' | 'InitiateCheckout' | 'Purchase' | 'Lead'
type Params = Record<string, unknown>
type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void
  queue: unknown[]
  push: unknown
  loaded: boolean
  version: string
}

declare global {
  interface Window {
    fbq?: Fbq
    _fbq?: Fbq
  }
}

// L'URL de ces pages contient un `session_id` Stripe qui donne accès aux
// coordonnées du client pendant 30 min. fbevents.js transmet l'URL complète à
// Meta : on ne le charge donc jamais ici (Purchase passe par une image).
const SENSITIVE_PATHS = ['/commande/succes', '/services/maintenance/succes']

let consent: 'unknown' | 'granted' | 'denied' = 'unknown'
let pending: Array<() => void> = []

function loadPixel(): boolean {
  if (window.fbq) return true
  if (SENSITIVE_PATHS.some((p) => window.location.pathname.startsWith(p))) return false

  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args)
    else fbq.queue.push(args)
  } as Fbq
  fbq.queue = []
  fbq.push = fbq
  fbq.loaded = true
  fbq.version = '2.0'
  window.fbq = fbq
  window._fbq = fbq

  const script = document.createElement('script')
  script.async = true
  script.src = 'https://connect.facebook.net/en_US/fbevents.js'
  document.head.appendChild(script)

  // Pas d'événements automatiques (clics, métadonnées) : uniquement les nôtres.
  fbq('set', 'autoConfig', false, META_PIXEL_ID)
  fbq('init', META_PIXEL_ID)
  // Les navigations internes suivantes sont suivies par fbevents.js lui-même.
  fbq('track', 'PageView')
  return true
}

export function setMetaConsent(granted: boolean) {
  if (granted) {
    if (consent === 'denied') window.fbq?.('consent', 'grant')
    consent = 'granted'
    loadPixel()
    const queued = pending
    pending = []
    queued.forEach((send) => send())
  } else {
    consent = 'denied'
    pending = []
    window.fbq?.('consent', 'revoke')
  }
}

/** Envoie tout de suite, attend le choix du visiteur, ou abandonne si refus. */
function whenConsented(send: () => void) {
  if (consent === 'granted') send()
  else if (consent === 'unknown') pending.push(send)
}

export function trackMeta(event: EventName, params: Params, eventId?: string) {
  whenConsented(() => {
    if (!loadPixel()) return
    window.fbq?.('track', event, params, eventId ? { eventID: eventId } : undefined)
  })
}

function readCookie(name: string): string | undefined {
  return document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
}

/** Purchase par image, avec une URL de page sans `session_id`. */
export function trackMetaPurchase(order: { eventId: string; value: number; contentIds: string[] }) {
  whenConsented(() => {
    const query = new URLSearchParams({
      id: META_PIXEL_ID,
      ev: 'Purchase',
      dl: `${window.location.origin}${window.location.pathname}`,
      ts: String(Date.now()),
      eid: order.eventId,
      'cd[value]': String(order.value),
      'cd[currency]': 'EUR',
      'cd[content_type]': 'product',
      'cd[content_ids]': JSON.stringify(order.contentIds),
    })
    const fbp = readCookie('_fbp')
    const fbc = readCookie('_fbc')
    if (fbp) query.set('fbp', fbp)
    if (fbc) query.set('fbc', fbc)
    const img = new Image()
    img.referrerPolicy = 'origin'
    img.src = `https://www.facebook.com/tr/?${query}`
  })
}
