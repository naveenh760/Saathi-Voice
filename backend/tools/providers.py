"""
Service provider abstractions and Phase-1 mock implementations for SaathiVoice tools.

Next-phase production upgrade: replace each Mock*Provider class with a real
integration (e.g., ONDC/Uber CabProvider, Android tel:/Twilio TelephonyProvider,
LiveGps LocationProvider, SMS/WhatsApp SosDispatchProvider, OS AlarmProvider)
without modifying llm_router.py, server.py, or the frontend UI.
"""

from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo


class LocationProvider(ABC):
    @abstractmethod
    def get_current_location(self) -> dict:
        pass


class CabProvider(ABC):
    @abstractmethod
    def quote_to_place(self, origin: dict, place: dict) -> dict:
        pass

    @abstractmethod
    def book_ride(self, origin: dict, place: dict, notify_contact: dict) -> dict:
        pass


class TelephonyProvider(ABC):
    @abstractmethod
    def place_call(self, contact: dict) -> dict:
        pass


class SosDispatchProvider(ABC):
    @abstractmethod
    def send_emergency_alert(self, location: dict, contacts: list, offline_sms: bool = False) -> dict:
        pass


class AlarmProvider(ABC):
    @abstractmethod
    def schedule_alarm(self, hour24: int, minute: int, display_time: str) -> dict:
        pass


class MemoryVaultProvider(ABC):
    @abstractmethod
    def lookup(self, memory_id: str, vault_items: list) -> dict:
        pass


class DateTimeProvider(ABC):
    @abstractmethod
    def get_current_datetime(self, lang: str = "en") -> dict:
        pass


class GeneralQaProvider(ABC):
    @abstractmethod
    def format_answer(self, question: str, answer: str) -> dict:
        pass


class WebSearchProvider(ABC):
    @abstractmethod
    def search(self, query: str) -> dict:
        pass


# ==================== PHASE 1 MOCK IMPLEMENTATIONS ====================

class MockLocationProvider(LocationProvider):
    def get_current_location(self) -> dict:
        return {
            "place": "MG Road Metro",
            "city": "Bengaluru",
            "coords": "12.9756° N, 77.6066° E",
            "provider": "mock-gps",
        }


class MockCabProvider(CabProvider):
    def quote_to_place(self, origin: dict, place: dict) -> dict:
        return {
            "pickup": origin["place"],
            "drop": place.get("address", "42, 4th Cross, Indiranagar, Bengaluru"),
            "destination_label": place.get("shortName") or place.get("label") or "Home",
            "estimated_eta_mins": 4,
            "provider": "mock-cab",
        }

    def book_ride(self, origin: dict, place: dict, notify_contact: dict) -> dict:
        return {
            "booking_id": f"CAB-{int(datetime.now(timezone.utc).timestamp())}",
            "status": "booked",
            "eta_mins": 4,
            "vehicle_plate": "KA-01-AB-1234",
            "pickup": origin["place"],
            "drop": place.get("address", "42, 4th Cross, Indiranagar, Bengaluru"),
            "notified_contact": notify_contact.get("name", "Rahul"),
            "provider": "mock-cab",
        }


class MockTelephonyProvider(TelephonyProvider):
    def place_call(self, contact: dict) -> dict:
        return {
            "call_id": f"CALL-{int(datetime.now(timezone.utc).timestamp())}",
            "status": "dialing",
            "contact_name": contact.get("name", "Rahul"),
            "role": contact.get("role", "Son"),
            "phone": contact.get("phone", "+91 98765 43210"),
            "provider": "mock-telephony",
        }


class MockSosDispatchProvider(SosDispatchProvider):
    def send_emergency_alert(self, location: dict, contacts: list, offline_sms: bool = False) -> dict:
        recipients = [c.get("name") for c in contacts if c.get("name")] or ["Rahul", "Priya"]
        return {
            "alert_id": f"SOS-{int(datetime.now(timezone.utc).timestamp())}",
            "status": "dispatched",
            "recipients": recipients,
            "location": location,
            "channels": ["offline-sms"] if offline_sms else ["live-alert", "sms-backup"],
            "provider": "mock-sos",
        }


class MockAlarmProvider(AlarmProvider):
    def schedule_alarm(self, hour24: int, minute: int, display_time: str) -> dict:
        return {
            "alarm_id": f"ALM-{int(datetime.now(timezone.utc).timestamp())}",
            "status": "scheduled",
            "hour24": hour24,
            "minute": minute,
            "display_time": display_time,
            "provider": "mock-local-alarm",
        }


class CaretakerVaultProvider(MemoryVaultProvider):
    """Provides structured read access to Caretaker contacts, Memory Vault, places, and alarms.

    The search_all() method no longer does any substring, token, or regex matching.
    Instead it serialises the entire Memory Wall as structured JSON so that the
    LLM synthesizer can decide what is relevant — removing every heuristic override
    and making the system truly agentic.
    """

    def lookup(self, memory_id: str, vault_items: list) -> dict:
        for item in vault_items or []:
            if item.get("id") == memory_id:
                return {
                    "found": True,
                    "memory_item": item,
                    "provider": "caretaker-vault",
                }
        return {"found": False, "memory_item": None, "provider": "caretaker-vault"}

    def build_memory_wall_facts(self, context: dict) -> str:
        """Render the full Memory Wall in second-person ('you'/'your') directly for the elder."""
        lines = []
        elder = (context.get("elderName") or "").strip() or "Elder"
        lines.append(f"- Your name is {elder}.")
        for c in (context.get("contacts") or []):
            name = (c.get("name") or "").strip()
            role = (c.get("role") or "").strip()
            phone = (c.get("phone") or "").strip()
            emerg = " (Emergency SOS contact)" if c.get("emergency") else ""
            phone_part = f", phone {phone}" if phone else ""
            lines.append(f"- Your {role} is {name}{phone_part}{emerg}.")
        for p in (context.get("places") or []):
            label = (p.get("label") or "Home").strip()
            short = f" ({(p.get('shortName') or '').strip()})" if p.get("shortName") else ""
            addr = (p.get("address") or "").strip()
            lines.append(f"- Your {label}{short} address is {addr}.")
        for m in (context.get("memoryVault") or []):
            title = (m.get("title") or "").strip()
            ans = (m.get("answer") or "").strip()
            if title and ans:
                lines.append(f"- Your {title}: {ans}.")
        alarms = [a.get("displayTime", "") for a in (context.get("alarms") or []) if a.get("displayTime")]
        if alarms:
            lines.append(f"- Your active alarms: {', '.join(alarms)}.")
        cab = context.get("activeCab")
        if cab:
            lines.append(f"- Your active cab: {cab.get('plate')} arriving in {cab.get('eta')} mins to {cab.get('drop')}.")
        return "\n".join(lines)

    def search_all(self, query: str, context: dict, synthesizer=None, lang: str = "en") -> dict:
        """Let the LLM semantically inspect the full Memory Wall facts.

        Zero regex, substring, or role-map heuristics: the entire Memory Wall is
        passed as clean bullet facts to the LLM, which returns:
          - status: "found" | "not_found" | "general_question"
          - answer: concise elder-friendly answer in the requested language
        """
        facts_text = self.build_memory_wall_facts(context)

        if synthesizer:
            try:
                llm_res = synthesizer(query, facts_text, lang)
                if isinstance(llm_res, dict) and llm_res.get("status") in ("found", "not_found", "general_question"):
                    return {
                        "status": llm_res["status"],
                        "found": llm_res["status"] == "found",
                        "answer": (llm_res.get("answer") or "").strip(),
                        "facts_text": facts_text,
                        "provider": "caretaker-vault-llm",
                    }
            except Exception:
                pass

        return {
            "status": "not_found",
            "found": False,
            "answer": "",
            "facts_text": facts_text,
            "provider": "caretaker-vault",
        }


class SystemDateTimeProvider(DateTimeProvider):
    def get_current_datetime(self, lang: str = "en") -> dict:
        tz_name = os.environ.get("TZ", "Asia/Kolkata")
        now = datetime.now(ZoneInfo(tz_name))
        date_str = now.strftime("%A, %d %B %Y")
        time_str = now.strftime("%-I:%M %p")
        if lang in ("hi", "hinglish"):
            answer_text = f"आज {date_str} है और अभी {time_str} बजे हैं।"
        else:
            answer_text = f"Today is {date_str}, and the time is {time_str}."
        return {
            "date": date_str,
            "time": time_str,
            "timezone": tz_name,
            "answer": answer_text,
            "provider": "system-clock",
        }


class LiveWebSearchProvider(WebSearchProvider):
    """Fetches fresh web snippets via Google/Serper API keys if configured, or keyless Wikipedia + Wikidata + Google News + DDG."""

    _WIKIDATA_PROPS = (
        ("P1308", "Current officeholder"),
        ("P35", "Head of state"),
        ("P6", "Head of government"),
        ("P36", "Capital"),
    )

    @staticmethod
    def should_search(query: str) -> bool:
        q = (query or "").strip()
        if not q:
            return False
        stripped = re.sub(r"^(what is|calculate|solve)\s+", "", q, flags=re.IGNORECASE).rstrip("?.! ")
        if re.fullmatch(r"[\d\s+\-*/().%^xX]+", stripped):
            return False
        return True

    @staticmethod
    def _clean_entity_query(query: str) -> str:
        s = re.sub(
            r"^(who is|who are|what is|what are|tell me|can you tell me|please tell me|please)\s+(the\s+)?",
            "",
            (query or "").strip(),
            flags=re.IGNORECASE,
        )
        return s.rstrip("?.! ").strip() or (query or "").strip()

    def _fetch_json(self, url: str, headers: dict = None, data: bytes = None, timeout: float = 4.0) -> dict:
        req = urllib.request.Request(
            url,
            data=data,
            headers={"User-Agent": "SaathiVoice/1.0 (+https://github.com/naveenh760/Saathi-Voice)", **(headers or {})},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="ignore"))

    def _search_serper(self, query: str) -> dict:
        api_key = os.environ.get("SERPER_API_KEY", "").strip()
        if not api_key:
            return {"snippets": [], "sources": []}
        payload = json.dumps({"q": query, "gl": "in", "hl": "en"}).encode("utf-8")
        data = self._fetch_json(
            "https://google.serper.dev/search",
            headers={"X-API-KEY": api_key, "Content-Type": "application/json"},
            data=payload,
            timeout=4.5,
        )
        snippets = []
        abox = data.get("answerBox") or {}
        if abox.get("answer") or abox.get("snippet"):
            snippets.append(f"Google Answer: {abox.get('answer') or abox.get('snippet')}")
        kg = data.get("knowledgeGraph") or {}
        if kg.get("title"):
            desc = kg.get("description") or kg.get("type") or ""
            snippets.append(f"Google Knowledge Graph: {kg['title']} ({desc})".strip())
        for item in (data.get("organic") or [])[:3]:
            if item.get("snippet"):
                snippets.append(f"{item.get('title', '')}: {item['snippet']}")
        return {"snippets": snippets, "sources": ["google-serper"] if snippets else []}

    def _search_google_cse(self, query: str) -> dict:
        api_key = os.environ.get("GOOGLE_CSE_API_KEY", "").strip()
        cx = os.environ.get("GOOGLE_CSE_ID", "").strip()
        if not (api_key and cx):
            return {"snippets": [], "sources": []}
        url = (
            "https://www.googleapis.com/customsearch/v1?"
            + urllib.parse.urlencode({"key": api_key, "cx": cx, "q": query, "num": 3})
        )
        data = self._fetch_json(url, timeout=4.5)
        snippets = [
            f"{item.get('title', '')}: {item['snippet']}"
            for item in (data.get("items") or [])[:3]
            if item.get("snippet")
        ]
        return {"snippets": snippets, "sources": ["google-cse"] if snippets else []}

    def _search_wikipedia_and_wikidata(self, query: str) -> tuple[list[str], list[str]]:
        snippets, sources = [], []
        clean_q = self._clean_entity_query(query)
        url = (
            "https://en.wikipedia.org/w/api.php?"
            + urllib.parse.urlencode({
                "action": "query",
                "generator": "search",
                "gsrsearch": clean_q,
                "gsrlimit": 2,
                "prop": "extracts|pageprops",
                "exintro": 1,
                "explaintext": 1,
                "exsentences": 3,
                "format": "json",
            })
        )
        try:
            data = self._fetch_json(url, timeout=3.5)
            pages = sorted((data.get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
            for p in pages:
                extract = (p.get("extract") or "").strip()
                if extract:
                    snippets.append(f"Wikipedia ({p.get('title', '')}): {extract[:280]}")
                    if "wikipedia" not in sources:
                        sources.append("wikipedia")

            top_qid = ((pages[0].get("pageprops") or {}).get("wikibase_item") if pages else None)
            if top_qid:
                wd = self._fetch_json(f"https://www.wikidata.org/wiki/Special:EntityData/{top_qid}.json", timeout=3.0)
                claims = ((wd.get("entities") or {}).get(top_qid) or {}).get("claims") or {}
                target_ids = []
                matched_props = []
                for prop_id, label in self._WIKIDATA_PROPS:
                    if prop_id in claims:
                        val = (claims[prop_id][0].get("mainsnak") or {}).get("datavalue") or {}
                        entity_id = (val.get("value") or {}).get("id") if isinstance(val.get("value"), dict) else None
                        if entity_id:
                            target_ids.append(entity_id)
                            matched_props.append((label, entity_id))
                if target_ids:
                    lbl_url = (
                        "https://www.wikidata.org/w/api.php?"
                        + urllib.parse.urlencode({
                            "action": "wbgetentities",
                            "ids": "|".join(target_ids),
                            "props": "labels",
                            "languages": "en",
                            "format": "json",
                        })
                    )
                    lbl_data = self._fetch_json(lbl_url, timeout=3.0)
                    entities = lbl_data.get("entities") or {}
                    facts = []
                    for label, eid in matched_props:
                        name = (((entities.get(eid) or {}).get("labels") or {}).get("en") or {}).get("value")
                        if name:
                            facts.append(f"{label} of {pages[0].get('title', '')} is {name}")
                    if facts:
                        # Prioritize concise structured Wikidata officeholder/capital facts ahead of long background prose
                        snippets = ["Verified Fact: " + "; ".join(facts) + "."] + snippets[:1]
                        sources.append("wikidata")
        except Exception:
            pass
        return snippets, sources

    def _search_google_news_rss(self, query: str) -> tuple[list[str], list[str]]:
        url = (
            "https://news.google.com/rss/search?"
            + urllib.parse.urlencode({"q": query, "hl": "en-IN", "gl": "IN", "ceid": "IN:en"})
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            xml_bytes = urllib.request.urlopen(req, timeout=3.5).read()
            root = ET.fromstring(xml_bytes)
            titles = []
            for item in root.findall("./channel/item")[:3]:
                title = (item.findtext("title") or "").strip()
                pub = (item.findtext("pubDate") or "").strip()
                if title:
                    titles.append(f"News ({pub[:16]}): {title}" if pub else f"News: {title}")
            return (titles, ["google-news-rss"]) if titles else ([], [])
        except Exception:
            return [], []

    def _search_ddg_instant(self, query: str) -> tuple[list[str], list[str]]:
        url = (
            "https://api.duckduckgo.com/?"
            + urllib.parse.urlencode({"q": query, "format": "json", "no_html": 1, "skip_disambig": 1})
        )
        try:
            data = self._fetch_json(url, timeout=3.0)
            snippets = []
            if data.get("Answer"):
                snippets.append(f"Instant Answer: {data['Answer']}")
            if data.get("AbstractText"):
                snippets.append(f"Summary: {data['AbstractText'][:280]}")
            return (snippets, ["duckduckgo"]) if snippets else ([], [])
        except Exception:
            return [], []

    def search(self, query: str) -> dict:
        if not self.should_search(query):
            return {"snippets": [], "sources": []}
        try:
            if os.environ.get("SERPER_API_KEY"):
                res = self._search_serper(query)
                if res["snippets"]:
                    return res
            if os.environ.get("GOOGLE_CSE_API_KEY") and os.environ.get("GOOGLE_CSE_ID"):
                res = self._search_google_cse(query)
                if res["snippets"]:
                    return res
        except Exception:
            pass

        snippets, sources = [], []
        with ThreadPoolExecutor(max_workers=3) as pool:
            f_wiki = pool.submit(self._search_wikipedia_and_wikidata, query)
            f_news = pool.submit(self._search_google_news_rss, query)
            f_ddg = pool.submit(self._search_ddg_instant, query)
            for fut in (f_wiki, f_ddg, f_news):
                try:
                    sn, src = fut.result(timeout=4.5)
                    snippets.extend(sn)
                    for s in src:
                        if s not in sources:
                            sources.append(s)
                except Exception:
                    pass
        return {"snippets": snippets[:6], "sources": sources}


class LocalLlmQaProvider(GeneralQaProvider):
    def format_answer(self, question: str, answer: str) -> dict:
        clean_answer = (answer or "").strip() or "I am here to help. Please ask your question again clearly."
        return {
            "question": question,
            "answer": clean_answer,
            "provider": "local-llm-qa",
        }

    def answer_grounded(
        self,
        question: str,
        fallback_answer: str,
        lang: str = "en",
        search_provider: WebSearchProvider = None,
        synthesizer=None,
        offline: bool = False,
    ) -> dict:
        if not offline and search_provider and synthesizer and search_provider.should_search(question):
            search_res = search_provider.search(question)
            snippets = search_res.get("snippets") or []
            if snippets:
                try:
                    synthesized = (synthesizer(question, snippets, lang) or "").strip()
                    if synthesized:
                        return {
                            "question": question,
                            "answer": synthesized,
                            "sources": search_res.get("sources") or [],
                            "snippets_used": len(snippets),
                            "provider": "live-web-search+llm",
                        }
                except Exception:
                    pass
        base = self.format_answer(question, fallback_answer)
        base["sources"] = []
        base["snippets_used"] = 0
        return base
