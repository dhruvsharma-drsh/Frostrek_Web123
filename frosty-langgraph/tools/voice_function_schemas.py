"""
Gemini Live tool declarations for the real-time voice pipeline.

Each declaration maps to an existing Python function in the codebase.
Gemini Live calls these tools mid-conversation when it detects the
user's intent matches a tool's description.
"""

from google.genai import types

# ── RAG Knowledge Base Search ─────────────────────────────────────────────────
rag_search_declaration = types.FunctionDeclaration(
    name="rag_search",
    description=(
        "Search the company knowledge base to answer questions about services, "
        "pricing, policies, products, team, working hours, or any company-specific "
        "information. Always call this tool before answering factual questions "
        "about the company. Do NOT answer from general knowledge."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "query": types.Schema(
                type="STRING",
                description="The user's question or topic to search for in the knowledge base",
            ),
        },
        required=["query"],
    ),
)

# ── Check Calendar Availability ───────────────────────────────────────────────
check_availability_declaration = types.FunctionDeclaration(
    name="check_availability",
    description=(
        "Check if a specific date and time slot is available on the company "
        "calendar before booking a meeting. Call this before confirming a booking."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "date": types.Schema(
                type="STRING",
                description="The date to check in YYYY-MM-DD format",
            ),
            "time": types.Schema(
                type="STRING",
                description="The start time in HH:MM 24-hour format",
            ),
        },
        required=["date", "time"],
    ),
)

# ── Book a Meeting ────────────────────────────────────────────────────────────
book_meeting_declaration = types.FunctionDeclaration(
    name="book_meeting",
    description=(
        "Schedule a meeting on the company Google Calendar. "
        "Only call this after the user has confirmed date, time, and email. "
        "Always check availability first."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "participant_name": types.Schema(
                type="STRING",
                description="Name of the person booking the meeting",
            ),
            "participant_email": types.Schema(
                type="STRING",
                description="Email address of the participant",
            ),
            "date": types.Schema(
                type="STRING",
                description="Meeting date in YYYY-MM-DD format",
            ),
            "time": types.Schema(
                type="STRING",
                description="Meeting start time in HH:MM 24-hour format",
            ),
            "title": types.Schema(
                type="STRING",
                description="Short meeting title or description",
            ),
        },
        required=["participant_email", "date", "time"],
    ),
)

# ── Cancel a Meeting ──────────────────────────────────────────────────────────
cancel_meeting_declaration = types.FunctionDeclaration(
    name="cancel_meeting",
    description=(
        "Cancel an existing meeting. Use when the user wants to cancel "
        "a previously scheduled appointment."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "participant_email": types.Schema(
                type="STRING",
                description="Email address used when booking the meeting",
            ),
        },
        required=["participant_email"],
    ),
)

# ── Send Email ────────────────────────────────────────────────────────────────
send_email_declaration = types.FunctionDeclaration(
    name="send_email",
    description=(
        "Send an email to the user. Use when the user explicitly asks to "
        "receive information, a summary, or any content via email."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "to_email": types.Schema(
                type="STRING",
                description="Recipient email address",
            ),
            "subject": types.Schema(
                type="STRING",
                description="Email subject line",
            ),
            "body": types.Schema(
                type="STRING",
                description="Email body content in plain text",
            ),
        },
        required=["to_email", "subject", "body"],
    ),
)

# ── Capture Lead ──────────────────────────────────────────────────────────────
capture_lead_declaration = types.FunctionDeclaration(
    name="capture_lead",
    description=(
        "Save a potential customer's contact information as a lead. "
        "Call this whenever the user voluntarily shares their name, email, "
        "or phone number during the conversation."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "name": types.Schema(
                type="STRING",
                description="The lead's name",
            ),
            "email": types.Schema(
                type="STRING",
                description="The lead's email address",
            ),
            "phone": types.Schema(
                type="STRING",
                description="The lead's phone number with country code",
            ),
            "interest": types.Schema(
                type="STRING",
                description="What the lead is interested in (services, products, etc.)",
            ),
        },
        required=[],
    ),
)


# ── Send WhatsApp Message ─────────────────────────────────────────────────────
send_whatsapp_declaration = types.FunctionDeclaration(
    name="send_whatsapp",
    description=(
        "Send a WhatsApp message to the user. Use when the user explicitly "
        "asks to receive information on WhatsApp, or says 'send it on WhatsApp'. "
        "Ask for their phone number with country code if not already known."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "phone": types.Schema(
                type="STRING",
                description="Phone number with country code, e.g. 919876543210",
            ),
            "message": types.Schema(
                type="STRING",
                description="The message content to send via WhatsApp",
            ),
        },
        required=["phone", "message"],
    ),
)

# ── Request Human Agent Handoff ───────────────────────────────────────────────
request_human_handoff_declaration = types.FunctionDeclaration(
    name="request_human_handoff",
    description=(
        "Transfer the conversation to a live human agent. Use ONLY when "
        "the user EXPLICITLY asks to speak with a real person, a human, "
        "a live agent, or says 'stop bot'. Do NOT use this for meeting "
        "bookings or 'connect me with your team' — use book_meeting instead."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "reason": types.Schema(
                type="STRING",
                description="Brief reason why the user wants a human agent",
            ),
        },
        required=[],
    ),
)

# ── Send Proposal ────────────────────────────────────────────────────────────
send_proposal_declaration = types.FunctionDeclaration(
    name="send_proposal",
    description=(
        "Send a business proposal or quotation to the user's email. "
        "Use when the user asks for a proposal, quote, or estimate."
    ),
    parameters=types.Schema(
        type="OBJECT",
        properties={
            "email": types.Schema(
                type="STRING",
                description="Email address to send the proposal to",
            ),
            "requirements": types.Schema(
                type="STRING",
                description="Summary of what the user needs in the proposal",
            ),
        },
        required=["email"],
    ),
)


def get_all_tool_declarations() -> list[types.Tool]:
    """Return all tool declarations as a list of Gemini Tool objects."""
    return [
        types.Tool(
            function_declarations=[
                rag_search_declaration,
                check_availability_declaration,
                book_meeting_declaration,
                cancel_meeting_declaration,
                send_email_declaration,
                capture_lead_declaration,
                send_whatsapp_declaration,
                request_human_handoff_declaration,
                send_proposal_declaration,
            ]
        )
    ]
