// @agora402/ai-sdk: Agora402's two tools for the Vercel AI SDK, ready to hand to generateText,
// streamText or an Agent. They come from @agora402/check and keep its rules: they read the 402 and
// answer; they never pay, sign or see a wallet, and without an answer the check never says `yes`.
//
//   const result = await generateText({ model, tools: agora402Tools(), prompt })

import { jsonSchema, tool } from 'ai'
import {
  CHECK_TOOL,
  FIND_TOOL,
  createChecker,
  runCheckTool,
  runFindTool,
  type CheckToolResult,
  type FindToolResult,
  type ToolOptions,
} from '@agora402/check'

export { CHECK_TOOL_NAME, FIND_TOOL_NAME } from '@agora402/check'
export type { CheckToolResult, FindToolResult, FoundService, ToolOptions } from '@agora402/check'

/** The input of check_x402_payment, as the model fills it. */
export interface CheckPaymentInput {
  url: string
  paymentRequired: string
}

/** The input of find_x402_service, as the model fills it. */
export interface FindServiceInput {
  query: string
  networks?: string[]
  maxPriceUsd?: string
  limit?: number
}

/** `check_x402_payment`: «should I pay this 402?». One checker per tool, so offline mode downloads the signed list once a day. */
export function checkX402PaymentTool(options: ToolOptions = {}) {
  const checker = options.checker ?? createChecker(options)
  return tool({
    description: CHECK_TOOL.description,
    inputSchema: jsonSchema<CheckPaymentInput>(CHECK_TOOL.inputSchema),
    execute: (input: CheckPaymentInput): Promise<CheckToolResult> => runCheckTool(input, { ...options, checker }),
  })
}

/** `find_x402_service`: search Agora402's catalog of measured x402 services. */
export function findX402ServiceTool(options: ToolOptions = {}) {
  return tool({
    description: FIND_TOOL.description,
    inputSchema: jsonSchema<FindServiceInput>(FIND_TOOL.inputSchema),
    execute: (input: FindServiceInput): Promise<FindToolResult> => runFindTool(input, options),
  })
}

/** Both tools, keyed by the names the model sees. Spread them into `tools`. */
export function agora402Tools(options: ToolOptions = {}) {
  const checker = options.checker ?? createChecker(options)
  return {
    [CHECK_TOOL.name]: checkX402PaymentTool({ ...options, checker }),
    [FIND_TOOL.name]: findX402ServiceTool(options),
  } as { check_x402_payment: ReturnType<typeof checkX402PaymentTool>; find_x402_service: ReturnType<typeof findX402ServiceTool> }
}
