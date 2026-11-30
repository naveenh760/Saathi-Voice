"""
LangChain @tool definitions, Pydantic schemas, and provider dispatcher for SaathiVoice.
In Phase 2, swap Mock*Provider implementations in tools/providers.py with real APIs
without modifying the LangChain tool schemas or router.
"""

from contextvars import ContextVar
from langchain_core.tools import tool
from pydantic import BaseModel, Field

from tools.providers import (
    CaretakerVaultProvider,
    LiveWebSearchProvider,
    LocalLlmQaProvider,
    MockAlarmProvider,
    MockCabProvider,
    MockLocationProvider,
    MockSosDispatchProvider,
    MockTelephonyProvider,
    SystemDateTimeProvider,
)

# Per-request execution context injected cleanly before invoking LangChain @tool functions
_REQ_CONTEXT: ContextVar[dict] = ContextVar("_REQ_CONTEXT", default={})


class SosArgs(BaseModel):
    reason: str = Field(default="emergency", description="Short reason such as lost, help, or emergency")


class CabArgs(BaseModel):
    destination: str = Field(default="Home", description="Saved place label such as Home")


class CallArgs(BaseModel):
    contact_name: str = Field(default="Rahul", description="Contact name or relationship role")


class MemoryRecallArgs(BaseModel):
    memory_id: str = Field(description="Exact id of the matching Memory Vault entry (e.g. mem-bp)")


class MemoryMissingArgs(BaseModel):
    topic: str = Field(default="unknown", description="Unstored topic asked about")


class AlarmArgs(BaseModel):
    hour24: int = Field(default=18, description="Hour in 24-hour format (0-23)")
    minute: int = Field(default=0, description="Minute (0-59)")
    period_hint: str = Field(default="evening", description="morning, afternoon, evening, or night")


class DateTimeArgs(BaseModel):
    query_type: str = Field(default="date", description="date, time, day, or both")


class GeneralQaArgs(BaseModel):
    question: str = Field(description="The user's general question")
    short_answer: str = Field(description="Concise, elder-friendly 1-2 sentence factual answer in the user's language")


class UnrecognizedArgs(BaseModel):
    pass


class PersonalContextSearchArgs(BaseModel):
    query: str = Field(description="Question or entity name/topic to inspect across Caretaker Contacts, Memory Vault, Places, Profile, and Alarms")


def _resolve_place(destination: str, places: list) -> dict:
    dest_l = (destination or "home").strip().lower()
    for p in places or []:
        candidates = [
            (p.get("label") or "").lower(),
            (p.get("shortName") or "").lower(),
            *[a.lower() for a in (p.get("aliases") or [])],
        ]
        if any(c and (c in dest_l or dest_l in c) for c in candidates):
            return p
    return (places or [{}])[0] or {
        "id": "place-home",
        "label": "Home",
        "shortName": "Indiranagar",
        "address": "42, 4th Cross, Indiranagar, Bengaluru",
    }


def _resolve_contact(contact_query: str, contacts: list) -> dict:
    q = (contact_query or "").strip().lower()
    # Exact match first across name, role, and aliases before substring fallback
    for c in contacts or []:
        candidates = [
            (c.get("name") or "").lower(),
            (c.get("role") or "").lower(),
            *[a.lower() for a in (c.get("aliases") or [])],
        ]
        if q and q in candidates:
            return c
    for c in contacts or []:
        candidates = [
            (c.get("name") or "").lower(),
            (c.get("role") or "").lower(),
            *[a.lower() for a in (c.get("aliases") or [])],
        ]
        if any(cand and len(cand) >= 3 and (cand in q or q in cand) for cand in candidates):
            return c
    emergency = [c for c in (contacts or []) if c.get("emergency")]
    return emergency[0] if emergency else ((contacts or [{}])[0] or {
        "id": "contact-son",
        "role": "Son",
        "name": "Rahul",
        "phone": "+91 98765 43210",
        "emergency": True,
    })


def _format_alarm_time(hour24: int, minute: int, lang: str) -> dict:
    h = max(0, min(23, int(hour24)))
    m = max(0, min(59, int(minute)))
    disp_h = 12 if h % 12 == 0 else h % 12
    ampm = "PM" if h >= 12 else "AM"
    min_str = f":{m:02d}" if m > 0 else ""

    if lang == "hinglish":
        period = "Raat" if h >= 19 else "Shaam" if h >= 16 else "Dopahar" if h >= 12 else "Subah"
        tts_period = "रात" if h >= 19 else "शाम" if h >= 16 else "दोपहर" if h >= 12 else "सुबह"
        spoken = f"{period} {disp_h}{min_str} baje"
        tts_phrase = f"{tts_period} {disp_h}{min_str} बजे"
    elif lang == "hi":
        tts_period = "रात" if h >= 19 else "शाम" if h >= 16 else "दोपहर" if h >= 12 else "सुबह"
        spoken = f"{tts_period} {disp_h}{min_str} बजे"
        tts_phrase = spoken
    else:
        spoken = f"{disp_h}{min_str} {ampm}"
        tts_phrase = spoken

    return {
        "hour24": h,
        "minute": m,
        "displayTime": f"{disp_h}:{m:02d} {ampm}",
        "spokenPhrase": spoken,
        "ttsPhrase": tts_phrase,
    }


@tool(args_schema=SosArgs)
def trigger_sos(reason: str = "emergency") -> dict:
    """Trigger immediate emergency SOS alert and share GPS location."""
    req = _REQ_CONTEXT.get()
    providers = req["providers"]
    ctx = req["context"]
    contacts = ctx.get("contacts") or []
    emerg = [c for c in contacts if c.get("emergency")] or contacts[:2]
    loc = providers["location"].get_current_location()
    output = providers["sos"].send_emergency_alert(loc, emerg, offline_sms=bool(ctx.get("offline")))
    return {
        "intent": "SOS",
        "confidence": "high",
        "tool_call": {"name": "trigger_sos", "args": {"reason": reason}, "output": output, "provider_mode": "mock"},
    }


@tool(args_schema=CabArgs)
def book_cab(destination: str = "Home") -> dict:
    """Book or quote a cab ride to a saved place such as Home."""
    req = _REQ_CONTEXT.get()
    providers = req["providers"]
    ctx = req["context"]
    place = _resolve_place(destination, ctx.get("places") or [])
    loc = providers["location"].get_current_location()
    quote = providers["cab"].quote_to_place(loc, place)
    return {
        "intent": "BOOK_CAB",
        "confidence": req["confidence"],
        "place": place,
        "tool_call": {"name": "book_cab", "args": {"destination": destination}, "output": quote, "provider_mode": "mock"},
    }


@tool(args_schema=CallArgs)
def call_contact(contact_name: str = "Rahul") -> dict:
    """Call a saved contact by name or relationship (Son=Rahul, Daughter=Priya, Doctor=Dr. Sharma)."""
    req = _REQ_CONTEXT.get()
    providers = req["providers"]
    ctx = req["context"]
    conf = req["confidence"]
    contact = _resolve_contact(contact_name, ctx.get("contacts") or [])
    output = (
        {"status": "awaiting_confirmation", "contact_name": contact.get("name"), "provider": "mock-telephony"}
        if conf == "medium"
        else providers["telephony"].place_call(contact)
    )
    return {
        "intent": "CALL_CONTACT",
        "confidence": conf,
        "contact": contact,
        "tool_call": {"name": "call_contact", "args": {"contact_name": contact_name}, "output": output, "provider_mode": "mock"},
    }


@tool(args_schema=MemoryRecallArgs)
def recall_memory(memory_id: str) -> dict:
    """Retrieve a saved fact from the Caretaker Memory Vault by exact memory_id."""
    req = _REQ_CONTEXT.get()
    providers = req["providers"]
    vault = req["context"].get("memoryVault") or []
    res = providers["memory"].lookup(memory_id, vault)
    if res["found"]:
        return {
            "intent": "MEMORY_RECALL",
            "confidence": "high",
            "memoryItem": res["memory_item"],
            "tool_call": {"name": "recall_memory", "args": {"memory_id": memory_id}, "output": res, "provider_mode": "caretaker-vault"},
        }
    return {
        "intent": "MEMORY_MISSING",
        "confidence": "high",
        "tool_call": {"name": "memory_missing", "args": {"topic": memory_id}, "output": res, "provider_mode": "caretaker-vault"},
    }


@tool(args_schema=MemoryMissingArgs)
def memory_missing(topic: str = "unknown") -> dict:
    """Handle memory questions whose topic is NOT saved in Memory Vault."""
    return {
        "intent": "MEMORY_MISSING",
        "confidence": "high",
        "tool_call": {"name": "memory_missing", "args": {"topic": topic}, "output": {"found": False}, "provider_mode": "caretaker-vault"},
    }


@tool(args_schema=AlarmArgs)
def set_alarm(hour24: int = 18, minute: int = 0, period_hint: str = "evening") -> dict:
    """Schedule a local alarm or reminder at the specified 24-hour time."""
    req = _REQ_CONTEXT.get()
    providers = req["providers"]
    h = int(hour24)
    hint = (period_hint or "").lower()
    if h < 12 and any(k in hint for k in ("evening", "night", "pm", "shaam", "raat")):
        h += 12
    elif h == 12 and any(k in hint for k in ("morning", "am", "subah")):
        h = 0
    time_obj = _format_alarm_time(h, minute, req["lang"])
    output = providers["alarm"].schedule_alarm(time_obj["hour24"], time_obj["minute"], time_obj["displayTime"])
    return {
        "intent": "SET_ALARM",
        "confidence": "high",
        "time": time_obj,
        "tool_call": {"name": "set_alarm", "args": {"hour24": hour24, "minute": minute, "period_hint": period_hint}, "output": output, "provider_mode": "mock"},
    }


@tool(args_schema=DateTimeArgs)
def get_current_datetime(query_type: str = "date") -> dict:
    """Get today's real date, day of the week, and current local time."""
    req = _REQ_CONTEXT.get()
    dt = req["providers"]["datetime"].get_current_datetime(lang=req["lang"])
    return {
        "intent": "GENERAL_ANSWER",
        "confidence": "high",
        "title": "Today's Date & Time",
        "answer": dt["answer"],
        "tool_call": {"name": "get_current_datetime", "args": {"query_type": query_type}, "output": dt, "provider_mode": "system-clock"},
    }


@tool(args_schema=GeneralQaArgs)
def answer_general_question(question: str, short_answer: str = "") -> dict:
    """Answer any general knowledge, weather/health tip, math, or everyday question concisely in 1-2 sentences."""
    req = _REQ_CONTEXT.get()
    qa = req["providers"]["qa"].answer_grounded(
        question=question,
        fallback_answer=short_answer,
        lang=req.get("lang", "en"),
        search_provider=req["providers"].get("web_search"),
        synthesizer=req.get("qa_synthesizer"),
        offline=bool((req.get("context") or {}).get("offline")),
    )
    return {
        "intent": "GENERAL_ANSWER",
        "confidence": "high",
        "title": "SaathiVoice Answer",
        "answer": qa["answer"],
        "tool_call": {
            "name": "answer_general_question",
            "args": {"question": question},
            "output": qa,
            "provider_mode": qa.get("provider", "local-llm-qa"),
        },
    }


@tool(args_schema=PersonalContextSearchArgs)
def search_personal_context(query: str) -> dict:
    """Inspect Caretaker Contacts (relationship/role/phone), Memory Vault notes, Saved Places, Elder Profile, and Active Alarms to answer personal questions."""
    req = _REQ_CONTEXT.get()
    ctx = req.get("context") or {}
    lang = req.get("lang", "en")
    memory_extractor = req.get("memory_extractor")
    search_res = req["providers"]["memory"].search_all(
        query, ctx, synthesizer=memory_extractor, lang=lang
    )

    status = search_res.get("status", "not_found")
    if status == "found":
        answer = (search_res.get("answer") or "").strip()
        if answer:
            return {
                "intent": "GENERAL_ANSWER",
                "confidence": "high",
                "title": "Personal Memory & Context",
                "answer": answer,
                "tool_call": {
                    "name": "search_personal_context",
                    "args": {"query": query},
                    "output": search_res,
                    "provider_mode": "caretaker-context-agent",
                },
            }

    if status == "general_question":
        return answer_general_question.invoke({"question": query, "short_answer": ""})

    return {
        "intent": "MEMORY_MISSING",
        "confidence": "high",
        "tool_call": {
            "name": "search_personal_context",
            "args": {"query": query},
            "output": {"found": False, "status": status},
            "provider_mode": "caretaker-vault",
        },
    }


@tool(args_schema=UnrecognizedArgs)
def unrecognized() -> dict:
    """Fallback ONLY when speech is pure noise or unintelligible gibberish."""
    return {
        "intent": "UNRECOGNIZED",
        "confidence": "low",
        "tool_call": {"name": "unrecognized", "args": {}, "output": {"matched": False}, "provider_mode": "none"},
    }


REGISTERED_TOOLS = [
    trigger_sos,
    book_cab,
    call_contact,
    search_personal_context,
    set_alarm,
    get_current_datetime,
    answer_general_question,
    unrecognized,
]
TOOL_MAP = {t.name: t for t in [*REGISTERED_TOOLS, recall_memory, memory_missing]}

TOOL_SCHEMAS = [
    {
        "name": t.name,
        "description": t.description,
        "parameters": t.args_schema.model_json_schema() if t.args_schema else {"type": "object", "properties": {}},
        "provider_mode": (
            "caretaker-context-agent" if t.name == "search_personal_context"
            else ("caretaker-vault" if "memory" in t.name
            else ("system-clock" if t.name == "get_current_datetime"
            else ("local-llm-qa+web-search" if t.name == "answer_general_question"
            else ("none" if t.name == "unrecognized" else "mock"))))
        ),
    }
    for t in REGISTERED_TOOLS
]


class ToolExecutor:
    def __init__(
        self,
        location_provider=None,
        cab_provider=None,
        telephony_provider=None,
        sos_provider=None,
        alarm_provider=None,
        memory_provider=None,
        datetime_provider=None,
        qa_provider=None,
        web_search_provider=None,
    ):
        self.location = location_provider or MockLocationProvider()
        self.cab = cab_provider or MockCabProvider()
        self.telephony = telephony_provider or MockTelephonyProvider()
        self.sos = sos_provider or MockSosDispatchProvider()
        self.alarm = alarm_provider or MockAlarmProvider()
        self.memory = memory_provider or CaretakerVaultProvider()
        self.datetime = datetime_provider or SystemDateTimeProvider()
        self.qa = qa_provider or LocalLlmQaProvider()
        self.web_search = web_search_provider or LiveWebSearchProvider()

    def _provider_bundle(self) -> dict:
        return {
            "location": self.location,
            "cab": self.cab,
            "telephony": self.telephony,
            "sos": self.sos,
            "alarm": self.alarm,
            "memory": self.memory,
            "datetime": self.datetime,
            "qa": self.qa,
            "web_search": self.web_search,
        }

    def execute(
        self,
        tool_name: str,
        args: dict,
        context: dict,
        lang: str = "hi",
        confidence: str = "high",
        qa_synthesizer=None,
        memory_extractor=None,
    ) -> dict:
        selected = TOOL_MAP.get(tool_name, unrecognized)
        token = _REQ_CONTEXT.set({
            "providers": self._provider_bundle(),
            "context": context or {},
            "lang": lang,
            "confidence": confidence,
            "qa_synthesizer": qa_synthesizer,
            "memory_extractor": memory_extractor,
        })
        try:
            return selected.invoke(args if selected is not unrecognized else {})
        except Exception:
            return unrecognized.invoke({})
        finally:
            _REQ_CONTEXT.reset(token)
