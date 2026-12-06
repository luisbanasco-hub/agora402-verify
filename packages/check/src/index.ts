// @agora402/check: check an x402 402 against Agora402 before paying. Read-only: it never touches
// money, keys or signatures, and without an answer it never says `yes`.

export { checkBeforePaying, createChecker, checkAgainstList, readAgora402Answer, urlKey, DEFAULT_BASE_URL, CHECK_PATH, LIST_PATH } from './check.js'
export type { Check, CheckOptions, Checker } from './check.js'
export { withPaymentCheck, withPaymentCheckAxios, PaymentBlocked } from './guard.js'
export type { GuardOptions, AxiosLike } from './guard.js'
export { verifyList, verifyJws, canonicalLine, rowsRoot, AGORA402_PUBLIC_KEY, LIST_SCHEMA } from './list.js'
export type { AcceptedKey, ListContent, ListRow, ListOption, VerifiedList, ListResult, ListFailure, VerifyListOptions } from './list.js'
export { readPaymentRequired, paymentRequiredOf, compareAmounts } from './payment-required.js'
export type { PaymentOption, ReadResult } from './payment-required.js'
export { REASONS, AGORA402_CODES } from './reasons.js'
export type { Decision, Reason, ReasonCode } from './reasons.js'
