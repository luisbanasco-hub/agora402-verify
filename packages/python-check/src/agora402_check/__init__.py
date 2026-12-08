"""agora402-check: check an x402 402 against Agora402 before paying.

Read-only: it never touches money, keys or signatures, and without an answer it never says ``yes``.
Python port of @agora402/check (same decisions on the same recorded vectors).
"""

from .check import CHECK_PATH, DEFAULT_BASE_URL, LIST_PATH, Check, Checker, Transport, check_against_list, check_before_paying, create_checker, default_transport, read_agora402_answer, url_key
from .list import AGORA402_PUBLIC_KEY, LIST_SCHEMA, ListFailure, VerifiedList, canonical_line, rows_root, verify_jws, verify_list
from .payment_required import PaymentOption, compare_amounts, read_payment_required, same_address
from .reasons import AGORA402_CODES, REASONS, Decision, Reason
from .tools import ADVICE, CHECK_TOOL, CHECK_TOOL_NAME, FIND_TOOL, FIND_TOOL_NAME, SEARCH_PATH, check_x402_payment, find_x402_service, read_search_answer, run_check_tool, run_find_tool, search_params

__version__ = "0.1.0"

__all__ = [
    "ADVICE", "AGORA402_CODES", "AGORA402_PUBLIC_KEY", "CHECK_PATH", "CHECK_TOOL", "CHECK_TOOL_NAME", "Check", "Checker",
    "DEFAULT_BASE_URL", "Decision", "FIND_TOOL", "FIND_TOOL_NAME", "LIST_PATH", "LIST_SCHEMA", "ListFailure", "PaymentOption",
    "REASONS", "Reason", "SEARCH_PATH", "Transport", "VerifiedList", "canonical_line", "check_against_list", "check_before_paying",
    "check_x402_payment", "compare_amounts", "create_checker", "default_transport", "find_x402_service", "read_agora402_answer",
    "read_payment_required", "read_search_answer", "rows_root", "run_check_tool", "run_find_tool", "same_address", "search_params",
    "url_key", "verify_jws", "verify_list",
]
