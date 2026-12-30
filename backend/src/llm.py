"""LLM Client Factory.

Kimi K3.2 Flash via Moonshot's OpenAI-compatible API.
"""

import os

from langchain_openai import ChatOpenAI
from pydantic import SecretStr

_MODEL = "kimi-k3.2-flash"
_BASE_URL = os.getenv("MOONSHOT_BASE_URL", "https://api.moonshot.ai/v1")
# This model always thinks first, and its thinking counts towards the limit.
_REASONING_EFFORT = "low"
_MAX_TOKENS = 8192


def get_chat_model() -> ChatOpenAI:
    """Create Kimi (Moonshot) chat model client."""
    api_key = os.getenv("MOONSHOT_API_KEY")
    if not api_key:
        raise RuntimeError("MOONSHOT_API_KEY is not set")
    return ChatOpenAI(
        model=_MODEL,
        reasoning_effort=_REASONING_EFFORT,
        max_completion_tokens=_MAX_TOKENS,
        api_key=SecretStr(api_key),
        base_url=_BASE_URL,
    )
