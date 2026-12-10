// @agora402/check: check an x402 402 against Agora402 before paying. Read-only: it never touches
// money, keys or signatures, and without an answer it never says `yes`.

export { checkBeforePaying, createChecker, checkAgainstList, readAgora402Answer, urlKey, DEFAULT_BASE_URL, CHECK_PATH, LIST_PATH, CLIENT_HEADER, DEFAULT_CLIENT, PACKAGE_VERSION } from './check.js'
export type { Check, CheckOptions, Checker, Fallback } from './check.js'
export { withPaymentCheck, withPaymentCheckAxios, PaymentBlocked } from './guard.js'
export type { GuardOptions, AxiosLike } from './guard.js'
export { verifyList, verifyJws, canonicalLine, rowsRoot, AGORA402_PUBLIC_KEY, LIST_SCHEMA } from './list.js'
export type { AcceptedKey, ListContent, ListRow, ListOption, VerifiedList, ListResult, ListFailure, VerifyListOptions } from './list.js'
export { readPaymentRequired, paymentRequiredOf, compareAmounts } from './payment-required.js'
export type { PaymentOption, ReadResult } from './payment-required.js'
export { REASONS, AGORA402_CODES } from './reasons.js'
export { CHECK_TOOL, FIND_TOOL, CHECK_TOOL_NAME, FIND_TOOL_NAME, ADVICE, runCheckTool, runFindTool, toToolResult, searchParams, readSearchAnswer, SEARCH_PATH } from './tools.js'
export type { ToolDefinition, ToolInputSchema, ToolOptions, CheckToolResult, FindToolResult, FoundService } from './tools.js'
export type { Decision, Reason, ReasonCode } from './reasons.js'
