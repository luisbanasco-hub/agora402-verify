// Why a check is not `yes`. The `no` reasons outrank the `review` ones.
//
// The codes map one to one to the ones Agora402 uses (`conviene_pagar` and the signed list),
// translated to English.

export type Decision = 'yes' | 'review' | 'no'

export const REASONS = {
  payee_sanctioned: { decision: 'no', message: 'A payTo in the 402 matches a sanctions list.' },
  payee_changed: {
    decision: 'no',
    message: "The 402's payTo is not the one Agora402 measured for this endpoint and network: the cheapest sign of a hijacked endpoint.",
  },
  service_suspended: { decision: 'no', message: 'Agora402 suspended this service under a public rule.' },
  price_increased: { decision: 'review', message: 'The 402 asks for more than the last measured price on that network and asset.' },
  payee_changed_recently: { decision: 'review', message: 'The payTo of this service changed in the last few days: confirm the seller announced it.' },
  unknown_endpoint: { decision: 'review', message: 'This URL is not an endpoint Agora402 measured: there is nothing to compare against.' },
  no_payable_options: { decision: 'review', message: 'The 402 has no readable payment option on a mainnet network.' },
  no_reference: { decision: 'review', message: 'The endpoint is known, but nothing was measured on the network and asset of this 402.' },
  unusual_option: { decision: 'review', message: 'An option in the 402 uses a scheme or parameters Agora402 does not measure (not `exact`, zero amount, odd timeout or flow, bad checksum).' },
  service_inactive: { decision: 'review', message: 'The service is listed as retired or not responding.' },
  list_expired: { decision: 'review', message: "The signed list expired: download today's list before relying on it." },
  list_unavailable: { decision: 'review', message: 'The signed list could not be downloaded or did not verify.' },
  agora402_unreachable: { decision: 'review', message: 'Agora402 could not be reached or gave an unexpected answer.' },
  request_rejected: { decision: 'review', message: 'Agora402 could not read this URL or this 402.' },
  other: { decision: 'review', message: 'Agora402 gave a reason this version of the package does not know.' },
} as const satisfies Record<string, { decision: Exclude<Decision, 'yes'>; message: string }>

export type ReasonCode = keyof typeof REASONS

export interface Reason {
  code: ReasonCode
  decision: Exclude<Decision, 'yes'>
  message: string
  /** The code as Agora402 wrote it (online mode), e.g. `destino_distinto`. */
  agora402Code?: string
}

/** Agora402's codes (Spanish, as served by `conviene_pagar` and used by the signed-list hook). */
export const AGORA402_CODES: Readonly<Record<string, ReasonCode>> = {
  destino_sancionado: 'payee_sanctioned',
  destino_distinto: 'payee_changed',
  destino_fuera_de_lista: 'payee_changed',
  servicio_suspendido: 'service_suspended',
  precio_subio: 'price_increased',
  destino_cambio_reciente: 'payee_changed_recently',
  servicio_desconocido: 'unknown_endpoint',
  servicio_fuera_de_lista: 'unknown_endpoint',
  sin_opciones_pagables: 'no_payable_options',
  sin_referencia: 'no_reference',
  servicio_inactivo: 'service_inactive',
  lista_vencida: 'list_expired',
}

export function reason(code: ReasonCode, extra: Partial<Pick<Reason, 'message' | 'agora402Code' | 'decision'>> = {}): Reason {
  const r: Reason = { code, decision: extra.decision ?? REASONS[code].decision, message: extra.message ?? REASONS[code].message }
  if (extra.agora402Code !== undefined) r.agora402Code = extra.agora402Code
  return r
}

/** The worst decision wins; with no reasons, `yes` (nothing measured says otherwise; it is not a guarantee). */
export function decide(reasons: readonly Reason[]): Decision {
  if (reasons.some((r) => r.decision === 'no')) return 'no'
  return reasons.length > 0 ? 'review' : 'yes'
}

/** `no` first, then by code, without duplicates. */
export function sortReasons(reasons: readonly Reason[]): Reason[] {
  const seen = new Set<string>()
  const unique = reasons.filter((r) => {
    const k = `${r.code}|${r.agora402Code ?? ''}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return unique.sort((a, b) => Number(a.decision !== 'no') - Number(b.decision !== 'no') || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}
