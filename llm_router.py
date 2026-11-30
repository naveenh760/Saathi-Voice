"""
LangChain LCEL + Open-Weight LLM Intent & Tool-Calling Router for SaathiVoice.
Pipeline: ChatPromptTemplate -> Qwen2.5-1.5B-Instruct (llama-cpp-python) -> JsonOutputParser -> @tool execution.
"""

from contextvars import ContextVar
from datetime import datetime
import os
from pathlib import Path
import threading
from zoneinfo import ZoneInfo

from langchain_core.output_parsers import JsonOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnableLambda

from tools.registry import REGISTERED_TOOLS, TOOL_SCHEMAS, ToolExecutor

ROOT_DIR = Path(__file__).resolve().parent
MODELS_DIR = Path(os.environ.get("SAATHIVOICE_MODELS_DIR", ROOT_DIR / "models"))
DEFAULT_LLM_FILENAME = os.environ.get("SAATHIVOICE_LLM_FILE", "qwen2.5-1.5b-instruct-q4_k_m.gguf")

try:
    from llama_cpp import Llama
except ImportError:
    Llama = None

try:
    from sarvamai import SarvamAI
except ImportError:
    SarvamAI = None

_ACTIVE_AI_MODE: ContextVar[str] = ContextVar("_ACTIVE_AI_MODE", default="local")


class LlmIntentRouter:
    def __init__(self, executor: ToolExecutor = None):
        self._lock = threading.Lock()
        self._llm = None
        self._sarvam_client = None
        self._sarvam_key = ""
        self.executor = executor or ToolExecutor()
        self.tools_description = "\n".join(f"- {t.name}: {t.description}" for t in REGISTERED_TOOLS)
        self._static_system_prompt = self._build_static_system_prompt()
        self.prompt = ChatPromptTemplate.from_messages([
            ("system", "{system_prompt}"),
            ("human", "{human_input}"),
        ])
        self.chain = self.prompt | RunnableLambda(self._call_llama) | JsonOutputParser()

    def model_path(self) -> Path:
        return MODELS_DIR / "llm" / DEFAULT_LLM_FILENAME

    def _get_sarvam(self):
        api_key = os.environ.get("SARVAM_API_KEY", "").strip()
        if SarvamAI is None or not api_key:
            return None
        with self._lock:
            if self._sarvam_client is None or self._sarvam_key != api_key:
                self._sarvam_client = SarvamAI(api_subscription_key=api_key)
                self._sarvam_key = api_key
            return self._sarvam_client

    def sarvam_ready(self) -> bool:
        return SarvamAI is not None and bool(os.environ.get("SARVAM_API_KEY", "").strip())

    def capabilities(self) -> dict:
        path = self.model_path()
        local_ready = Llama is not None and path.exists() and path.stat().st_size > 0
        cloud_ready = self.sarvam_ready()
        sarvam_model = os.environ.get("SAATHIVOICE_SARVAM_LLM_MODEL", "sarvam-105b")
        return {
            "local_llm_ready": local_ready,
            "llm_ready": local_ready or cloud_ready,
            "llm_engine": "langchain+qwen2.5-1.5b-instruct" if local_ready else (f"sarvam-{sarvam_model}" if cloud_ready else "not-downloaded"),
            "cloud_llm_ready": cloud_ready,
            "cloud_llm_engine": f"sarvam-{sarvam_model}" if cloud_ready else None,
            "tools_registered": [t["name"] for t in TOOL_SCHEMAS],
        }

    def preload(self):
        llm = self._get_llm()
        if llm is None:
            return None
        # Warm up KV cache for the static system prompt + default context prefix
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
                "system_prompt": self._static_system_prompt,
                "human_input": self._format_human_input("hello", default_ctx),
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
                auto_threads = min(8, max(4, os.cpu_count() or 4))
                threads = int(os.environ.get("SAATHIVOICE_LLM_THREADS", str(auto_threads)))
                self._llm = Llama(
                    model_path=str(path),
                    n_ctx=2048,
                    n_batch=512,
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
                max_tokens=85,
                response_format={"type": "json_object"},
            )
        return completion["choices"][0]["message"]["content"]

    def _build_static_system_prompt(self) -> str:
        # Concise, non-redundant prompt (~260 tokens) keeps CPU prefill & KV resets fast
        return (
            "SaathiVoice LangChain Agent (English/Hindi/Hinglish). Reply ONLY JSON:\n"
            '{"tool":"<name>","args":{...},"confidence":"high"|"medium"|"low"}\n'
            "Tools:\n"
            "- trigger_sos(reason): urgent medical/safety emergency, fell down, pain, or elder lost outdoors.\n"
            "- book_cab(destination): user wants to book/get a cab or taxi ride.\n"
            "- call_contact(contact_name): ONLY when user wants to CALL/PHONE/DIAL someone. Set confidence='medium' if just a hesitant name.\n"
            "- set_alarm(hour24,minute,period_hint): ONLY to CREATE/SET a new alarm or reminder.\n"
            "- get_current_datetime(query_type): today's date, day, or current time.\n"
            "- search_personal_context(query): ANY personal question about family/children/contacts, phone numbers, home address, existing alarms, medicines, keys, visitors, or personal belongings (saved or missing).\n"
            "- answer_general_question(question,short_answer): DEFAULT fallback for all general knowledge, current affairs, science, weather, math, or anything not covered above.\n"
            "- unrecognized(): ONLY pure meaningless gibberish.\n"
            "Examples:\n"
            '"Help, I fell down"->{"tool":"trigger_sos","args":{"reason":"fell"},"confidence":"high"}\n'
            '"Book a cab home"->{"tool":"book_cab","args":{"destination":"Home"},"confidence":"high"}\n'
            '"Mere bete ko phone lagao"->{"tool":"call_contact","args":{"contact_name":"Son"},"confidence":"high"}\n'
            '"Who is Vikram?"->{"tool":"search_personal_context","args":{"query":"Who is Vikram?"},"confidence":"high"}\n'
            '"What are my children\'s names?"->{"tool":"search_personal_context","args":{"query":"What are my children\'s names?"},"confidence":"high"}\n'
            '"Meri car ki chabi kahan hai?"->{"tool":"search_personal_context","args":{"query":"Meri car ki chabi kahan hai?"},"confidence":"high"}\n'
            '"What alarms are set?"->{"tool":"search_personal_context","args":{"query":"What alarms are set?"},"confidence":"high"}\n'
            '"What is today\'s date?"->{"tool":"get_current_datetime","args":{"query_type":"date"},"confidence":"high"}\n'
            '"Who is the US president?"->{"tool":"answer_general_question","args":{"question":"Who is the US president?","short_answer":""},"confidence":"high"}\n'
            '"Shaam 6 baje alarm laga do"->{"tool":"set_alarm","args":{"hour24":18,"minute":0,"period_hint":"evening"},"confidence":"high"}\n'
            '"umm wo... Rahul..."->{"tool":"call_contact","args":{"contact_name":"Rahul"},"confidence":"medium"}'
        )

    def _format_human_input(self, utterance: str, context: dict) -> str:
        elder = (context.get("elderName") or "Dadaji").strip()
        places = ", ".join(
            f"{p.get('label', 'Home')}({p.get('shortName', '')}: {p.get('address', '')})"
            for p in (context.get("places") or [])
        ) or "Home(Indiranagar)"
        contacts = ", ".join(
            f"{c.get('name')}={c.get('role')}[{c.get('phone', '')}]({','.join((c.get('aliases') or [])[:3])})"
            for c in (context.get("contacts") or [])
        ) or "Rahul=Son(beta,bete,son), Priya=Daughter(beti,daughter), Dr. Sharma=Doctor(doctor)"
        vault_parts = []
        for m in (context.get("memoryVault") or []):
            ans_full = (m.get("answer") or "")[:120].strip()
            vault_parts.append(f"{m.get('id')}:{m.get('title')} => {ans_full}" if ans_full else f"{m.get('id')}:{m.get('title')}")
        vault = "; ".join(vault_parts) or "none"
        alarms = ", ".join(a.get("displayTime", "") for a in (context.get("alarms") or []) if a.get("displayTime")) or "none"
        return (
            f"Memory Wall: Elder={elder} | Places={places} | Contacts={contacts} | Vault={vault} | Alarms={alarms}\n"
            f"Query: {utterance}"
        )

    def _complete_json(self, messages: list[dict], max_tokens: int = 120) -> str:
        """Execute JSON completion using Sarvam cloud Token Factory when mode=='cloud', else local Llama."""
        if _ACTIVE_AI_MODE.get() == "cloud" and self.sarvam_ready():
            try:
                client = self._get_sarvam()
                model = os.environ.get("SAATHIVOICE_SARVAM_LLM_MODEL", "sarvam-105b")
                res = client.chat.completions_v2(
                    model=model,
                    messages=messages,
                    reasoning_effort="none",
                    temperature=0.0,
                    max_tokens=max_tokens,
                    response_format={"type": "json_object"},
                )
                return (res.choices[0].message.content or "").strip()
            except Exception as exc:
                print(f"[SaathiVoice] Sarvam LLM fallback to local: {exc}")

        llm = self._get_llm()
        if llm is None:
            return ""
        with self._lock:
            completion = llm.create_chat_completion(
                messages=messages,
                temperature=0.0,
                max_tokens=max_tokens,
                response_format={"type": "json_object"},
            )
        return (completion["choices"][0]["message"]["content"] or "").strip()

    def extract_from_memory_wall(self, question: str, facts_text: str, lang: str = "en") -> dict:
        """Grounded LLM extraction over Memory Wall bullet facts without regex or substring heuristics."""
        if not (_ACTIVE_AI_MODE.get() == "cloud" and self.sarvam_ready()) and self._get_llm() is None:
            return {"status": "not_found", "answer": ""}

        lang_rule = (
            "Write answer in clear simple Hindi (Devanagari)."
            if lang == "hi"
            else ("Write answer in simple Hinglish." if lang == "hinglish" else "Write answer in clear simple English.")
        )
        mem_system = (
            "You are speaking directly to the user (an elder asking about their own life). "
            "Read the Personal Memory Facts below and answer ONLY using those exact facts.\n"
            'Reply ONLY JSON: {"status":"found"|"not_found"|"general_question","answer":"<1-2 warm second-person sentences, or empty>"}\n'
            "Rules:\n"
            "- ALWAYS address the user as 'you'/'your' (or 'आप'/'आपके' in Hindi). NEVER refer to the user in the third person by their name unless they specifically ask what their name is.\n"
            "- status='found': ONLY if the exact asked item/person is in the facts below. Speak naturally in 1-2 short sentences (e.g. 'Your children are Vikram and Priya.' or 'Vikram is your Son. His phone number is ...').\n"
            "- status='not_found': if the asked item/person is NOT in the facts below (e.g. car keys when only Spare keys exist, or glasses/wallet/PIN).\n"
            "- status='general_question': if it is general world knowledge unrelated to the user's personal memory.\n"
            f"- Never invent facts not written below. {lang_rule}"
        )
        messages = [
            {"role": "system", "content": mem_system},
            {"role": "user", "content": f"Personal Memory Facts:\n{facts_text}\n\nQuestion: {question}"},
        ]
        raw = self._complete_json(messages, max_tokens=150)
        try:
            parsed = JsonOutputParser().parse(raw)
            if isinstance(parsed, dict) and parsed.get("status") in ("found", "not_found", "general_question"):
                return {
                    "status": parsed["status"],
                    "answer": (parsed.get("answer") or "").strip(),
                }
        except Exception:
            pass
        return {"status": "not_found", "answer": ""}

    def answer_with_context(
        self,
        question: str,
        snippets: list[str],
        lang: str = "en",
        source_label: str = "CURRENT FACT UPDATE",
    ) -> str:
        if not snippets:
            return ""
        if not (_ACTIVE_AI_MODE.get() == "cloud" and self.sarvam_ready()) and self._get_llm() is None:
            return ""
        tz_name = os.environ.get("TZ", "Asia/Kolkata")
        today_str = datetime.now(ZoneInfo(tz_name)).strftime("%A, %d %B %Y")
        lang_rule = (
            "Write short_answer in clear simple Hindi (Devanagari)."
            if lang == "hi"
            else ("Write short_answer in simple Hinglish." if lang == "hinglish" else "Write short_answer in clear simple English.")
        )
        facts_block = "\n".join(f"- {s[:280]}" for s in snippets[:6])
        # Reuse _static_system_prompt as message 0 so local llama.cpp retains the cached KV prefix across agent steps
        messages = [
            {"role": "system", "content": self._static_system_prompt},
            {
                "role": "user",
                "content": (
                    f"{source_label} ({today_str}):\n{facts_block}\n"
                    f"Call answer_general_question for: {question}. "
                    f"IMPORTANT: answer warmly in 1-2 short elder-friendly sentences using ONLY the facts above (ignore outdated memory). {lang_rule}"
                ),
            },
        ]
        raw = self._complete_json(messages, max_tokens=110)
        try:
            parsed = JsonOutputParser().parse(raw)
            ans = ((parsed.get("args") or {}).get("short_answer") or "").strip()
            if ans and not ans.startswith("{"):
                return ans
        except Exception:
            pass
        if raw and not raw.startswith("{"):
            return raw
        return ""

    def route_and_execute(self, utterance: str, context: dict, lang: str = "hi", mode: str = "cloud") -> dict:
        text = (utterance or "").strip()
        if not text:
            return self.executor.execute("unrecognized", {}, context, lang=lang, confidence="low")

        use_cloud = mode == "cloud"
        if use_cloud and not self.sarvam_ready():
            return None
        if not use_cloud and self._get_llm() is None:
            return None

        mode_token = _ACTIVE_AI_MODE.set("cloud" if use_cloud else "local")
        try:
            try:
                if use_cloud:
                    raw_route = self._complete_json(
                        [
                            {"role": "system", "content": self._static_system_prompt},
                            {"role": "user", "content": self._format_human_input(text, context)},
                        ],
                        max_tokens=100,
                    )
                    parsed = JsonOutputParser().parse(raw_route)
                else:
                    parsed = self.chain.invoke({
                        "system_prompt": self._static_system_prompt,
                        "human_input": self._format_human_input(text, context),
                    })
            except Exception:
                parsed = {"tool": "unrecognized", "args": {}, "confidence": "low"}

            tool_name = parsed.get("tool", "unrecognized")
            args = parsed.get("args") if isinstance(parsed.get("args"), dict) else {}
            confidence = parsed.get("confidence", "high")

            # True agentic fallback: if the LLM produced an unknown tool name, fall back to general Q&A
            if tool_name not in {t.name for t in REGISTERED_TOOLS}:
                tool_name = "answer_general_question"
                args = {"question": text, "short_answer": ""}

            result = self.executor.execute(
                tool_name,
                args,
                context,
                lang=lang,
                confidence=confidence,
                qa_synthesizer=self.answer_with_context,
                memory_extractor=self.extract_from_memory_wall,
            )
            sarvam_model = os.environ.get("SAATHIVOICE_SARVAM_LLM_MODEL", "sarvam-105b")
            result["engine"] = (
                f"langchain-agent+sarvam-{sarvam_model}"
                if use_cloud
                else "langchain-agent+qwen2.5-1.5b-instruct"
            )
            result["raw_llm_output"] = parsed
            result["agent_trace"] = [
                {"step": 1, "selected_tool": tool_name, "args": args, "confidence": confidence},
                {"step": 2, "executed_tool": (result.get("tool_call") or {}).get("name"), "provider_mode": (result.get("tool_call") or {}).get("provider_mode")},
            ]
            return result
        finally:
            _ACTIVE_AI_MODE.reset(mode_token)


llm_router = LlmIntentRouter()
