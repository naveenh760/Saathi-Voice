"""
Service provider abstractions and Phase-1 mock implementations for SaathiVoice tools.

Next-phase production upgrade: replace each Mock*Provider class with a real
integration (e.g., ONDC/Uber CabProvider, Android tel:/Twilio TelephonyProvider,
LiveGps LocationProvider, SMS/WhatsApp SosDispatchProvider, OS AlarmProvider)
without modifying llm_router.py, server.py, or the frontend UI.
"""

from abc import ABC, abstractmethod
from datetime import datetime, timezone
import os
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
    def lookup(self, memory_id: str, vault_items: list) -> dict:
        for item in vault_items or []:
            if item.get("id") == memory_id:
                return {
                    "found": True,
                    "memory_item": item,
                    "provider": "caretaker-vault",
                }
        return {"found": False, "memory_item": None, "provider": "caretaker-vault"}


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


class LocalLlmQaProvider(GeneralQaProvider):
    def format_answer(self, question: str, answer: str) -> dict:
        clean_answer = (answer or "").strip() or "I am here to help. Please ask your question again clearly."
        return {
            "question": question,
            "answer": clean_answer,
            "provider": "local-llm-qa",
        }
