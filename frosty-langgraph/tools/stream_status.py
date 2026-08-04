"""Emit progressive status messages to the widget stream during scheduling."""
from __future__ import annotations

from logger_config import logger


def emit_status(message: str) -> None:
    if not message:
        return
    try:
        from langgraph.config import get_stream_writer

        writer = get_stream_writer()
        if writer:
            writer({"status": message})
    except Exception as e:
        logger.debug("emit_status skipped: %s", e)
