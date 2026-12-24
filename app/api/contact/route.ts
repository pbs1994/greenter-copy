import { after, NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { resend } from '@/lib/resend'
import { contactRequestTemplate } from '@/lib/email-templates'
import { getClientIp, isRateLimitedPerMinute } from '@/lib/rate-limit'
import { isPlausibleName, isPlausiblePhone } from '@/lib/lead-guard'
import { verifyTurnstile } from '@/lib/turnstile'
import { readMetaBrowserData, sendMetaEvent } from '@/lib/meta-capi'
import { REFERRAL_COOKIE, resolveReferralCode } from '@/lib/referral'

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'contact@greenter.fr'
const FROM_EMAIL = process.env.FROM_EMAIL ? `Greenter <${process.env.FROM_EMAIL}>` : 'Greenter <contact@greenter.fr>'

const META_EVENT_ID_REGEX = /^lead-[a-z0-9-]{8,60}$/

/**
 * Sanitize user input: strip HTML tags and control characters
 */
function sanitizeInput(input: string, maxLength = 500): string {
  return input
    .replace(/[\r\n]+/g, ' ')     // Replace newlines (prevent header injection)
    .replace(/<[^>]*>/g, '')       // Strip HTML tags
    .replace(/[<>&"']/g, '')       // Remove dangerous characters
    .trim()
    .slice(0, maxLength)
}

/**
 * Phone numbers go into `tel:` HTML hrefs in the admin email. Restrict to
 * the strict set of characters a phone number can legally contain so that
 * no URL scheme or HTML attribute can be smuggled in via a stray
 * `javascript:` / quote / whitespace, even if `sanitizeInput` upstream
 * changes one day.
 */
function sanitizePhone(input: string, maxLength = 20): string {
  return input.replace(/[^+\d\s().-]/g, '').trim().slice(0, maxLength)
}

export async function POST(request: NextRequest) {
  try {
    if (isRateLimitedPerMinute(request, 'contact', 5)) {
      return NextResponse.json({ error: 'Trop de requêtes, veuillez réessayer plus tard' }, { status: 429 })
    }

    const { name, email, phone, service, message, website, turnstileToken, metaEventId } = await request.json()

    // Validation basique - email optionnel pour le formulaire simplifié
    if (!name || !phone) {
      return NextResponse.json(
        { error: 'Le nom et le téléphone sont obligatoires' },
        { status: 400 }
      )
    }

    // Validate string types
    if (typeof name !== 'string' || typeof phone !== 'string') {
      return NextResponse.json({ error: 'Format invalide' }, { status: 400 })
    }

    // Seul Turnstile bloque. Les autres signaux ne font que marquer la demande
    // comme "spam probable" : l'email part quand même, pour ne jamais perdre
    // un vrai prospect qui aurait mal tapé son numéro.
    if (!(await verifyTurnstile(turnstileToken, getClientIp(request)))) {
      return NextResponse.json({ error: 'Vérification anti-spam échouée, veuillez réessayer' }, { status: 403 })
    }

    const spamReasons: string[] = []
    if (typeof website === 'string' && website.trim() !== '') spamReasons.push('champ caché rempli')
    if (!isPlausiblePhone(phone)) spamReasons.push('numéro de téléphone invalide')
    if (!isPlausibleName(name)) spamReasons.push('nom incohérent')
    const isSuspect = spamReasons.length > 0

    // Valider le format email et rejeter les tentatives d'injection d'en-têtes
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const sanitizedEmail = email && typeof email === 'string'
      && emailRegex.test(email) && !email.includes('\n') && !email.includes('\r')
      ? email.slice(0, 254)
      : undefined

    // Lead venant d'un lien de parrainage agent ? Le cookie ne contient que
    // le code brut (posé par middleware.ts sur n'importe quelle page) — on
    // ne le résout en agent que maintenant, seulement si nécessaire.
    const referralCode = request.cookies.get(REFERRAL_COOKIE)?.value
    const agent = await resolveReferralCode(referralCode)

    const sanitizedName = sanitizeInput(name, 100)
    const sanitizedServiceLabel = sanitizeInput(service || '', 100)
    const sanitizedMessage = (isSuspect ? `⚠️ SPAM PROBABLE (${spamReasons.join(', ')}). ` : '')
      + sanitizeInput(message || 'Demande de devis', 2000)
    const sanitizedPhoneValue = sanitizePhone(phone)

    // Envoyer l'email au gérant
    const { data, error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: ADMIN_EMAIL,
      replyTo: sanitizedEmail,
      subject: `${isSuspect ? '⚠️ Spam probable - ' : ''}Nouvelle demande de contact - ${sanitizedName}`,
      html: contactRequestTemplate({
        name: sanitizedName,
        email: sanitizedEmail || 'Non renseigné',
        phone: sanitizedPhoneValue,
        service: sanitizedServiceLabel,
        message: sanitizedMessage,
        agentName: agent?.full_name ? sanitizeInput(agent.full_name, 100) : undefined,
      }),
    })

    if (error) {
      console.error('Resend error:', error)
      return NextResponse.json({ error: 'Erreur lors de l\'envoi' }, { status: 500 })
    }

    // Si le lead vient d'un agent, créer aussi son dossier dans l'Espace
    // Partenaires (sinon l'admin serait "au courant" par email mais l'agent
    // ne verrait jamais rien apparaître dans son propre pipeline).
    if (agent && !isSuspect) {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
      )
      const { error: dealError } = await supabase.from('deals').insert({
        agent_id: agent.id,
        first_touch_agent_id: agent.id,
        client_name: sanitizedName,
        client_phone: sanitizedPhoneValue,
        client_email: sanitizedEmail || null,
        product: sanitizedServiceLabel || null,
        deal_type: 'devis',
        status: 'nouveau',
        source: 'agent_link_contact_form',
        notes: sanitizedMessage,
      })
      if (dealError) {
        // Ne pas faire échouer la requête pour le visiteur — l'email admin
        // est déjà parti, c'est le canal de secours si ce insert rate.
        console.error('Contact form: échec création dossier agent:', dealError)
      }
    }

    // Suivi publicitaire, seulement si le visiteur a accepté les cookies
    // marketing. Un spam probable n'est pas compté : il fausserait le ciblage.
    const metaBrowser = isSuspect ? null : readMetaBrowserData(request)
    if (metaBrowser && typeof metaEventId === 'string' && META_EVENT_ID_REGEX.test(metaEventId)) {
      after(() =>
        sendMetaEvent({
          name: 'Lead',
          eventId: metaEventId,
          sourceUrl: (request.headers.get('referer') || 'https://www.greenter.fr/').split(/[?#]/)[0],
          browser: metaBrowser,
          customer: { name: sanitizedName, phone: sanitizedPhoneValue, email: sanitizedEmail },
          customData: { content_name: sanitizedServiceLabel },
        })
      )
    }

    return NextResponse.json({ success: true, data, countLead: !isSuspect })
  } catch (error) {
    console.error('Contact form error:', error)
    return NextResponse.json(
      { error: 'Erreur serveur' },
      { status: 500 }
    )
  }
}
