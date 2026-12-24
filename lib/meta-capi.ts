/**
 * Meta Conversions API (serveur). Rien n'est envoyé sans consentement
 * marketing, ni sans META_CAPI_ACCESS_TOKEN. Un échec est journalisé mais
 * jamais propagé : le suivi publicitaire ne doit pas bloquer une commande.
 */
import { createHash } from 'crypto'
import type { NextRequest } from 'next/server'
import { getClientIp } from '@/lib/rate-limit'
import { META_PIXEL_ID } from '@/lib/meta-pixel'

const GRAPH_VERSION = 'v26.0'
const TIMEOUT_MS = 3000
const STRIPE_METADATA_MAX = 500

export interface MetaBrowserData {
  fbp?: string
  fbc?: string
  ip?: string
  userAgent?: string
}

export interface MetaCustomer {
  email?: string | null
  phone?: string | null
  name?: string | null
  city?: string | null
  postalCode?: string | null
  country?: string | null
}

export interface MetaServerEvent {
  name: 'InitiateCheckout' | 'Purchase' | 'Lead'
  eventId: string
  eventTime?: number
  sourceUrl: string
  browser: MetaBrowserData
  customer?: MetaCustomer
  customData: Record<string, unknown>
}

/** Lit le cookie de vanilla-cookieconsent. */
export function hasMarketingConsent(ccCookie: string | undefined): boolean {
  if (!ccCookie) return false
  for (const read of [(v: string) => v, decodeURIComponent]) {
    try {
      const categories = JSON.parse(read(ccCookie))?.categories
      return Array.isArray(categories) && categories.includes('marketing')
    } catch {
      // essai suivant
    }
  }
  return false
}

/** Données du navigateur, ou null si le visiteur n'a pas donné son accord. */
export function readMetaBrowserData(request: NextRequest): MetaBrowserData | null {
  if (!hasMarketingConsent(request.cookies.get('cc_cookie')?.value)) return null
  const ip = getClientIp(request)
  return {
    fbp: request.cookies.get('_fbp')?.value,
    fbc: request.cookies.get('_fbc')?.value,
    ip: ip === 'unknown' ? undefined : ip,
    userAgent: request.headers.get('user-agent') || undefined,
  }
}

/** Stripe refuse les valeurs de plus de 500 caractères. */
export function toStripeMetadata(browser: MetaBrowserData): Record<string, string> {
  const metadata: Record<string, string> = { meta_consent: '1' }
  if (browser.fbp && browser.fbp.length <= STRIPE_METADATA_MAX) metadata.meta_fbp = browser.fbp
  if (browser.fbc && browser.fbc.length <= STRIPE_METADATA_MAX) metadata.meta_fbc = browser.fbc
  if (browser.ip) metadata.meta_ip = browser.ip
  if (browser.userAgent) metadata.meta_ua = browser.userAgent.slice(0, STRIPE_METADATA_MAX)
  return metadata
}

export function fromStripeMetadata(
  metadata: Record<string, string> | null | undefined
): MetaBrowserData | null {
  if (metadata?.meta_consent !== '1') return null
  return {
    fbp: metadata.meta_fbp,
    fbc: metadata.meta_fbc,
    ip: metadata.meta_ip,
    userAgent: metadata.meta_ua,
  }
}

/** IDs produits du panier, stockés en JSON dans les metadata Stripe. */
export function contentIdsFromMetadata(items: string | undefined): string[] {
  try {
    const parsed = JSON.parse(items || '[]')
    return Array.isArray(parsed) ? parsed.map((i) => i?.productId).filter(Boolean) : []
  } catch {
    return []
  }
}

function hash(value: string | null | undefined, normalize: (v: string) => string) {
  const normalized = value ? normalize(value.trim().toLowerCase()) : ''
  return normalized ? [createHash('sha256').update(normalized).digest('hex')] : undefined
}

/** Chiffres avec indicatif pays : Stripe donne « +33… », les formulaires « 06… ». */
function internationalPhone(value: string): string {
  return value
    .replace(/\D/g, '')
    .replace(/^00/, '')
    .replace(/^330/, '33')
    .replace(/^0(?=\d{9}$)/, '33')
}

export function buildUserData(browser: MetaBrowserData, customer: MetaCustomer = {}) {
  const same = (v: string) => v
  const noSpaces = (v: string) => v.replace(/\s/g, '')
  const nameParts = customer.name?.trim().split(/\s+/) ?? []
  return {
    client_ip_address: browser.ip,
    client_user_agent: browser.userAgent,
    fbp: browser.fbp,
    fbc: browser.fbc,
    em: hash(customer.email, same),
    ph: hash(customer.phone, internationalPhone),
    fn: hash(nameParts[0], same),
    ln: hash(nameParts.slice(1).join(' '), same),
    ct: hash(customer.city, (v) => v.replace(/[\s\p{P}]/gu, '')),
    zp: hash(customer.postalCode, noSpaces),
    country: hash(customer.country, same),
  }
}

export async function sendMetaEvent(event: MetaServerEvent): Promise<void> {
  const token = process.env.META_CAPI_ACCESS_TOKEN
  if (!token) return

  try {
    const response = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${META_PIXEL_ID}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        data: [
          {
            event_name: event.name,
            event_time: event.eventTime ?? Math.floor(Date.now() / 1000),
            event_id: event.eventId,
            event_source_url: event.sourceUrl,
            action_source: 'website',
            user_data: buildUserData(event.browser, event.customer),
            custom_data: event.customData,
          },
        ],
        // Uniquement pendant les tests (Events Manager → Test events).
        ...(process.env.META_TEST_EVENT_CODE
          ? { test_event_code: process.env.META_TEST_EVENT_CODE }
          : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      console.error(`Meta CAPI ${event.name} refusé (${response.status}):`, (await response.text()).slice(0, 500))
    }
  } catch (error) {
    console.error(`Meta CAPI ${event.name} non envoyé:`, error instanceof Error ? error.message : error)
  }
}
