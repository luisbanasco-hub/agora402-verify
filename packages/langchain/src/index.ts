// @agora402/langchain: Agora402's two tools for LangChain JS (and LangGraph, which takes the same
// tools). They come from @agora402/check and keep its rules: they read the 402 and answer; they never
// pay, sign or see a wallet, and without an answer the check never says `yes`.
//
//   const llm = model.bindTools([...agora402Tools()])
//
// Each tool answers with `content_and_artifact`: the model reads the JSON text, your code gets the object.

import { tool } from '@langchain/core/tools'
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

/** `check_x402_payment`: «should I pay this 402?». One checker per tool, so offline mode downloads the signed list once a day. */
export function checkX402PaymentTool(options: ToolOptions = {}) {
  const checker = options.checker ?? createChecker(options)
  return tool(
    async (input: unknown): Promise<[string, CheckToolResult]> => {
      const r = await runCheckTool(input, { ...options, checker })
      return [JSON.stringify(r), r]
    },
    { name: CHECK_TOOL.name, description: CHECK_TOOL.description, schema: CHECK_TOOL.inputSchema, responseFormat: 'content_and_artifact' },
  )
}

/** `find_x402_service`: search Agora402's catalog of measured x402 services. */
export function findX402ServiceTool(options: ToolOptions = {}) {
  return tool(
    async (input: unknown): Promise<[string, FindToolResult]> => {
      const r = await runFindTool(input, options)
      return [JSON.stringify(r), r]
    },
    { name: FIND_TOOL.name, description: FIND_TOOL.description, schema: FIND_TOOL.inputSchema, responseFormat: 'content_and_artifact' },
  )
}

/** Both tools, sharing one checker. */
export function agora402Tools(options: ToolOptions = {}) {
  const checker = options.checker ?? createChecker(options)
  return [checkX402PaymentTool({ ...options, checker }), findX402ServiceTool(options)] as const
}
