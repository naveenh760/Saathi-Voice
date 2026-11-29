"""
LangChain LCEL + Open-Weight LLM Intent & Tool-Calling Router for SaathiVoice.
Pipeline: ChatPromptTemplate -> Qwen2.5-1.5B-Instruct (llama-cpp-python) -> JsonOutputParser -> @tool execution.
"""

import os
from pathlib import Path
import re
import threading

from langchain_core.output_parsers import JsonOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnableLambda
from langchain_core.tools import render_text_description

from tools.registry import REGISTERED_TOOLS, TOOL_SCHEMAS, ToolExecutor

ROOT_DIR = Path(__file__).resolve().parent
MODELS_DIR = Path(os.environ.get("SAATHIVOICE_MODELS_DIR", ROOT_DIR / "models"))
DEFAULT_LLM_FILENAME = os.environ.get("SAATHIVOICE_LLM_FILE", "qwen2.5-1.5b-instruct-q4_k_m.gguf")

try:
    from llama_cpp import Llama
except ImportError:
    Llama = None


SOS_FAST_PATTERNS = re.compile(
    r"\b(sos|help|emergency|bachao|lost|rasta bhool|bhool gaya|bhool gayi|madat)\b|(मदद|बचाओ|रास्ता भूल|खो गया|खो गई)",
    re.IGNORECASE,
)

CONTRADICTING_MEMORY_NOUNS = (
    "car", "gaadi", "bike", "scooter", "chashma", "glasses", "spectacles",
    "wallet", "purse", "batua", "passport", "umbrella", "कार", "गाड़ी", "चश्मा", "बटुआ",
)


class LlmIntentRouter:
    def __init__(self, executor: ToolExecutor = None):
        self._lock = threading.Lock()
        self._llm = None
        self.executor = executor or ToolExecutor()
        self.tools_description = render_text_description(REGISTERED_TOOLS)
        self.prompt = ChatPromptTemplate.from_messages([
            ("system", "{system_prompt}"),
            ("human", "{utterance}"),
        ])
        self.chain = self.prompt | RunnableLambda(self._call_llama) | JsonOutputParser()

    def model_path(self) -> Path:
        return MODELS_DIR / "llm" / DEFAULT_LLM_FILENAME

    def capabilities(self) -> dict:
        path = self.model_path()
        ready = Llama is not None and path.exists() and path.stat().st_size > 0
        return {
            "llm_ready": ready,
            "llm_engine": "langchain+qwen2.5-1.5b-instruct" if ready else "rule-fallback",
            "tools_registered": [t["name"] for t in TOOL_SCHEMAS],
        }

    def preload(self):
        llm = self._get_llm()
        if llm is None:
            return None
        # Warm up KV cache with default system prompt so the first user request runs in ~3s
        try:
            default_ctx = {
                "places": [{"label": "Home", "shortName": "Indiranagar"}],
                "contacts": [
                    {"name": "Rahul", "role": "Son", "aliases": ["beta", "bete", "son"]},
                    {"name": "Priya", "role": "Daughter", "aliases": ["beti", "daughter"]},
                    {"name": "Dr. Sharma", "role": "Doctor", "aliases": ["doctor"]},
                ],
                "memoryVault": [
                    {"id": "mem-bp", "title": "Evening BP medicine"},
                    {"id": "mem-keys", "title": "Spare keys"},
                    {"id": "mem-visitor", "title": "Today's visitor"},
                ],
            }
            self.chain.invoke({
                "system_prompt": self._build_system_prompt(default_ctx),
                "utterance": "hello",
            })
        except Exception:
            pass
        return llm

    def _get_llm(self):
        if Llama is None:
            return None
        path = self.model_path()
        if not path.exists():
            return None
        with self._lock:
            if self._llm is None:
                threads = int(os.environ.get("SAATHIVOICE_LLM_THREADS", "4"))
                self._llm = Llama(
                    model_path=str(path),
                    n_ctx=1024,
                    n_batch=256,
                    n_threads=threads,
                    n_threads_batch=threads,
                    verbose=False,
                )
            return self._llm

    def _call_llama(self, prompt_value) -> str:
        llm = self._get_llm()
        if llm is None:
            raise RuntimeError("Local LLM not loaded")
        messages = [
            {"role": "system" if m.type == "system" else "user", "content": m.content}
            for m in prompt_value.to_messages()
        ]
        with self._lock:
            completion = llm.create_chat_completion(
                messages=messages,
                temperature=0.0,
                max_tokens=110,
                response_format={"type": "json_object"},
            )
        return completion["choices"][0]["message"]["content"]

    def _build_system_prompt(self, context: dict) -> str:
        places = ", ".join(f"{p.get('label', 'Home')}({p.get('shortName', '')})" for p in (context.get("places") or [])) or "Home(Indiranagar)"
        contacts = ", ".join(
            f"{c.get('name')}={c.get('role')}({','.join((c.get('aliases') or [])[:3])})"
            for c in (context.get("contacts") or [])
        ) or "Rahul=Son(beta,bete), Priya=Daughter(beti)"
        vault = "; ".join(f"{m.get('id')}:{m.get('title')}" for m in (context.get("memoryVault") or [])) or "none"

        return (
            "SaathiVoice LangChain router (English/Hindi/Hinglish). Reply ONLY JSON:\n"
            '{"tool": "<name>", "args": {...}, "confidence": "high"|"medium"|"low"}\n'
            f"Places: {places}\nContacts: {contacts}\nVault: {vault}\n"
            f"Tools:\n{self.tools_description}\n"
            "Rules:\n"
            "- For recall_memory(memory_id), use ONLY ids listed in Vault.\n"
            "- For personal/private lost-item questions NOT in Vault (e.g. car keys, wallet, glasses, ATM PIN), call memory_missing(topic).\n"
            "- For date, day, or current time questions (e.g. today's date, what time), call get_current_datetime.\n"
            "- For any other general knowledge, math, or everyday question, call answer_general_question(question, short_answer) with a clear 1-2 sentence answer in the user's language.\n"
            "- For call_contact(contact_name), map beta/bete/son -> Rahul, beti/daughter -> Priya, doctor -> Dr. Sharma.\n"
            "- If user hesitates on a contact name without a verb (e.g. 'umm wo... Rahul...'), call call_contact with confidence=\"medium\".\n"
            "Examples:\n"
            '"Mujhe ghar jana hai, cab book kar do" -> {"tool":"book_cab","args":{"destination":"Home"},"confidence":"high"}\n'
            '"Mere bete ko phone lagao" -> {"tool":"call_contact","args":{"contact_name":"Rahul"},"confidence":"high"}\n'
            '"Meri shaam ki BP dawai?" -> {"tool":"recall_memory","args":{"memory_id":"mem-bp"},"confidence":"high"}\n'
            '"Who is visiting me today evening?" -> {"tool":"recall_memory","args":{"memory_id":"mem-visitor"},"confidence":"high"}\n'
            '"Meri car ki chabi kahan hai?" -> {"tool":"memory_missing","args":{"topic":"car keys"},"confidence":"high"}\n'
            '"What is today\'s date?" -> {"tool":"get_current_datetime","args":{"query_type":"date"},"confidence":"high"}\n'
            '"What is the capital of India?" -> {"tool":"answer_general_question","args":{"question":"What is the capital of India?","short_answer":"The capital of India is New Delhi."},"confidence":"high"}\n'
            '"Shaam 6 baje ka alarm laga do" -> {"tool":"set_alarm","args":{"hour24":18,"minute":0,"period_hint":"evening"},"confidence":"high"}\n'
            '"umm wo... Rahul..." -> {"tool":"call_contact","args":{"contact_name":"Rahul"},"confidence":"medium"}\n'
            '"blah blah kuch samajh nahi" -> {"tool":"unrecognized","args":{},"confidence":"low"}'
        )

    def route_and_execute(self, utterance: str, context: dict, lang: str = "hi") -> dict:
        text = (utterance or "").strip()
        if not text:
            return self.executor.execute("unrecognized", {}, context, lang=lang, confidence="low")

        # Deterministic SOS safety override
        if SOS_FAST_PATTERNS.search(text):
            res = self.executor.execute("trigger_sos", {"reason": "emergency_phrase"}, context, lang=lang, confidence="high")
            res["engine"] = "safety-fastpath"
            return res

        if self._get_llm() is None:
            return None

        try:
            parsed = self.chain.invoke({
                "system_prompt": self._build_system_prompt(context),
                "utterance": text,
            })
        except Exception:
            parsed = {"tool": "unrecognized", "args": {}, "confidence": "low"}

        tool_name = parsed.get("tool", "unrecognized")
        args = parsed.get("args") if isinstance(parsed.get("args"), dict) else {}
        confidence = parsed.get("confidence", "high")

        # Post-LLM safety guardrails for hesitation & unstored object queries
        cleaned_tokens = re.sub(r"\b(umm+|uh+|ah+|er+|hmm+|wo|woh|matlab)\b", " ", text.lower()).strip().split()
        if tool_name == "call_contact" and len(cleaned_tokens) <= 2 and not any(
            v in text.lower() for v in ("call", "phone", "ring", "lagao", "कॉल", "फोन", "फ़ोन")
        ):
            confidence = "medium"

        if tool_name == "recall_memory" and any(noun in text.lower() for noun in CONTRADICTING_MEMORY_NOUNS):
            tool_name = "memory_missing"
            args = {"topic": text}

        result = self.executor.execute(tool_name, args, context, lang=lang, confidence=confidence)
        result["engine"] = "langchain+qwen2.5-1.5b-instruct"
        result["raw_llm_output"] = parsed
        return result


llm_router = LlmIntentRouter()
