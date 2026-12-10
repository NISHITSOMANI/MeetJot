"""
Google Calendar Service - CLI used by Electron main.

Output contract: EXACTLY ONE JSON object on stdout; all logs go to stderr;
exit code 0 for every handled outcome so the caller can always parse stdout.

Usage:
    service.py <action> <client_secrets_path_or_json> <token_path> [args...]

    authenticate                         (the ONLY action that may open a browser)
    status                               (token present + usable? never opens a browser)
    create_event   <event_json>
    list_events    [max_results]
    update_event   <event_id> <updates_json>
    delete_event   <event_id>
    search_events  <query> [max_results]
    disconnect

Any positional argument may be "-" to read that value from stdin (JSON for
*_json args). Only one "-" per call.

event_json: {"summary", "description", "start_time", "end_time", "all_day",
             "timezone" (IANA), "location", "attendees": [emails],
             "meetingId", "meetjotItemId"}
  - start_time/end_time: ISO-8601 with offset ("2026-12-08T15:00:00+05:30").
    A naive datetime is accepted only when "timezone" is given.
  - all_day: start_time may be "YYYY-MM-DD" (or a datetime; its date is used);
    end defaults to the next day (Google end dates are exclusive).

Error shape: {"success": false, "code": "<CODE>", "error": "<message>"}
Codes: NOT_AUTHENTICATED, REAUTH_REQUIRED, AUTH_TIMEOUT, AUTH_FAILED,
       INVALID_INPUT, INVALID_TIME, NOT_FOUND, NETWORK, API_ERROR,
       BAD_REQUEST, DEPENDENCY_MISSING, INTERNAL_ERROR
"""
import json
import os
import socket
import sys
from datetime import date, datetime, timedelta, timezone as dt_timezone
from typing import Any, Dict, List, Optional

# Keep stdout clean for the single JSON result.
_REAL_STDOUT = sys.stdout
sys.stdout = sys.stderr
_EMITTED = False

# Bound every socket operation (googleapiclient/httplib2 has no default).
socket.setdefaulttimeout(20)

try:
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
except ImportError:  # pragma: no cover
    ZoneInfo = None  # type: ignore
    ZoneInfoNotFoundError = Exception  # type: ignore

_GOOGLE_IMPORT_ERROR = None
try:
    from google.auth.transport.requests import Request
    from google.auth.exceptions import RefreshError, TransportError
    from google.oauth2.credentials import Credentials
    from google_auth_oauthlib.flow import InstalledAppFlow
    from googleapiclient.discovery import build
    from googleapiclient.errors import HttpError
except Exception as _e:  # pragma: no cover
    _GOOGLE_IMPORT_ERROR = _e

    class RefreshError(Exception):  # type: ignore
        pass

    class TransportError(Exception):  # type: ignore
        pass

    class HttpError(Exception):  # type: ignore
        pass

try:
    from httplib2.error import HttpLib2Error as _HttpLib2Error
except Exception:  # pragma: no cover
    class _HttpLib2Error(Exception):  # type: ignore
        pass

NETWORK_ERRORS = (TransportError, _HttpLib2Error, socket.timeout, socket.gaierror,
                  TimeoutError, ConnectionError)

SCOPES = ['https://www.googleapis.com/auth/calendar']
AUTH_TIMEOUT_SECONDS = 180
DEFAULT_EVENT_MINUTES = 30


def log(msg: str) -> None:
    print(f"[calendar_service] {msg}", file=sys.stderr)


def emit(obj: Dict[str, Any]) -> None:
    global _EMITTED
    if _EMITTED:
        log(f"suppressed extra output: {obj}")
        return
    _EMITTED = True
    _REAL_STDOUT.write(json.dumps(obj, default=str) + "\n")
    _REAL_STDOUT.flush()


class CalendarError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message

    def to_dict(self) -> Dict[str, Any]:
        return {"success": False, "code": self.code, "error": self.message}


# ---------------------------------------------------------------------- #
# Pure helpers (unit-testable, no Google dependencies)
# ---------------------------------------------------------------------- #
def _zone(tz_name: Optional[str]):
    if not tz_name:
        return None
    if ZoneInfo is None:
        raise CalendarError("INVALID_TIME", "zoneinfo is unavailable; cannot use IANA timezones")
    try:
        return ZoneInfo(str(tz_name))
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        raise CalendarError("INVALID_TIME", f"Unknown timezone: {tz_name}")


def parse_datetime(value: str, tz_name: Optional[str], field: str) -> datetime:
    """Parse ISO-8601. Naive values require tz_name; result is always aware."""
    s = str(value or "").strip()
    if not s:
        raise CalendarError("INVALID_TIME", f"{field} is required")
    if s.endswith("Z") or s.endswith("z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        raise CalendarError("INVALID_TIME", f"{field} is not a valid ISO-8601 datetime: {value}")
    if dt.tzinfo is None or dt.utcoffset() is None:
        zone = _zone(tz_name)
        if zone is None:
            raise CalendarError(
                "INVALID_TIME",
                f"{field} has no UTC offset; provide an offset or a 'timezone' (IANA name)")
        dt = dt.replace(tzinfo=zone)
    return dt


def parse_date(value: str, field: str) -> date:
    s = str(value or "").strip()
    if not s:
        raise CalendarError("INVALID_TIME", f"{field} is required")
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        raise CalendarError("INVALID_TIME", f"{field} is not a valid date: {value}")


def _fmt(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def build_time_fields(start_time: Any, end_time: Any, all_day: bool,
                      tz_name: Optional[str]) -> Dict[str, Dict[str, str]]:
    """Return {"start": {...}, "end": {...}} for a Google Calendar event body."""
    if tz_name:
        _zone(tz_name)  # validate early
    if all_day:
        start_d = parse_date(start_time, "start_time")
        end_d = None
        if end_time:
            try:
                end_d = parse_date(end_time, "end_time")
            except CalendarError:
                end_d = None
        if end_d is None or end_d <= start_d:
            end_d = start_d + timedelta(days=1)
        return {"start": {"date": start_d.isoformat()}, "end": {"date": end_d.isoformat()}}

    start_dt = parse_datetime(start_time, tz_name, "start_time")
    if end_time:
        end_dt = parse_datetime(end_time, tz_name, "end_time")
    else:
        end_dt = start_dt + timedelta(minutes=DEFAULT_EVENT_MINUTES)
    if end_dt <= start_dt:
        raise CalendarError("INVALID_TIME", "end_time must be after start_time")

    start = {"dateTime": _fmt(start_dt)}
    end = {"dateTime": _fmt(end_dt)}
    if tz_name:
        start["timeZone"] = str(tz_name)
        end["timeZone"] = str(tz_name)
    return {"start": start, "end": end}


def build_event_body(event_data: Dict[str, Any]) -> Dict[str, Any]:
    """Build the Google Calendar insert body from MeetJot event data."""
    if not isinstance(event_data, dict):
        raise CalendarError("INVALID_INPUT", "event data must be a JSON object")
    summary = str(event_data.get("summary") or "").strip()
    if not summary:
        raise CalendarError("INVALID_INPUT", "summary is required")

    body: Dict[str, Any] = {
        "summary": summary,
        "description": str(event_data.get("description") or ""),
    }
    body.update(build_time_fields(
        event_data.get("start_time"),
        event_data.get("end_time"),
        bool(event_data.get("all_day")),
        event_data.get("timezone") or None,
    ))

    location = event_data.get("location")
    if location:
        body["location"] = str(location)
    attendees = event_data.get("attendees") or []
    if isinstance(attendees, str):
        attendees = [a.strip() for a in attendees.split(",")]
    emails = [str(a).strip() for a in attendees if a and "@" in str(a)]
    if emails:
        body["attendees"] = [{"email": e} for e in emails]

    private: Dict[str, str] = {}
    if event_data.get("meetingId") not in (None, ""):
        private["meetjot_meeting_id"] = str(event_data["meetingId"])
    if event_data.get("meetjotItemId") not in (None, ""):
        private["meetjot_item_id"] = str(event_data["meetjotItemId"])
    if private:
        body["extendedProperties"] = {"private": private}
    return body


# ---------------------------------------------------------------------- #
# Credentials
# ---------------------------------------------------------------------- #
def _load_client_config(credentials_json: Any) -> Dict[str, Any]:
    if isinstance(credentials_json, dict):
        return credentials_json
    if not credentials_json:
        raise CalendarError("AUTH_FAILED", "Google OAuth client configuration is missing")
    s = str(credentials_json)
    if os.path.isfile(s):
        try:
            with open(s, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            raise CalendarError("AUTH_FAILED", f"Failed to read client secrets file: {e}")
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        raise CalendarError("AUTH_FAILED", "Client secrets are neither a file path nor valid JSON")


def _remove_token(token_path: str) -> None:
    try:
        if token_path and os.path.exists(token_path):
            os.remove(token_path)
            log("Removed stale token file")
    except OSError as e:
        log(f"Could not remove stale token file: {e}")


def _save_token(token_path: str, creds) -> None:
    try:
        with open(token_path, "w", encoding="utf-8") as f:
            f.write(creds.to_json())
    except OSError as e:
        log(f"Could not save token file: {e}")


def load_existing_credentials(token_path: str):
    """
    Load (and refresh if needed) stored credentials WITHOUT any interactive flow.
    Raises CalendarError NOT_AUTHENTICATED / REAUTH_REQUIRED / NETWORK.
    """
    if not token_path or not os.path.exists(token_path):
        raise CalendarError("NOT_AUTHENTICATED", "Google Calendar is not connected")
    try:
        creds = Credentials.from_authorized_user_file(token_path, SCOPES)
    except Exception as e:
        log(f"Token file unreadable: {e}")
        _remove_token(token_path)
        raise CalendarError("REAUTH_REQUIRED", "Stored Google token is invalid; please reconnect Google Calendar")

    if creds and creds.valid:
        return creds
    if creds and creds.refresh_token:
        try:
            creds.refresh(Request())
        except RefreshError as e:
            log(f"Refresh failed: {e}")
            _remove_token(token_path)
            raise CalendarError("REAUTH_REQUIRED",
                                "Google access was revoked or expired; please reconnect Google Calendar")
        except TransportError as e:
            raise CalendarError("NETWORK", f"Could not reach Google to refresh the token: {e}")
        _save_token(token_path, creds)
        return creds
    _remove_token(token_path)
    raise CalendarError("REAUTH_REQUIRED", "Stored Google token cannot be refreshed; please reconnect Google Calendar")


def run_interactive_auth(credentials_json: Any, token_path: str, timeout_seconds: int = AUTH_TIMEOUT_SECONDS):
    client_config = _load_client_config(credentials_json)
    try:
        flow = InstalledAppFlow.from_client_config(client_config, SCOPES)
    except Exception as e:
        raise CalendarError("AUTH_FAILED", f"Invalid OAuth client configuration: {e}")
    try:
        creds = flow.run_local_server(
            port=0,
            authorization_prompt_message="",
            open_browser=True,
            timeout_seconds=timeout_seconds,
        )
    except Exception as e:
        # On timeout google-auth-oauthlib fails while reading the (missing) redirect.
        log(f"Interactive auth did not complete: {e!r}")
        raise CalendarError("AUTH_TIMEOUT",
                            f"Google sign-in was not completed within {timeout_seconds} seconds")
    if not creds:
        raise CalendarError("AUTH_FAILED", "Google sign-in failed")
    _save_token(token_path, creds)
    return creds


# ---------------------------------------------------------------------- #
# Service wrapper
# ---------------------------------------------------------------------- #
def _http_error(e: "HttpError") -> CalendarError:
    status = getattr(getattr(e, "resp", None), "status", None)
    try:
        status = int(status) if status is not None else None
    except (TypeError, ValueError):
        status = None
    reason = str(e)
    try:
        content = json.loads(e.content.decode("utf-8"))
        reason = content.get("error", {}).get("message") or reason
    except Exception:
        pass
    if status == 401:
        return CalendarError("REAUTH_REQUIRED", f"Google rejected the stored token: {reason}")
    if status == 404:
        return CalendarError("NOT_FOUND", reason)
    if status == 400:
        return CalendarError("INVALID_INPUT", reason)
    return CalendarError("API_ERROR", reason)


class GoogleCalendarService:
    def __init__(self, creds):
        self.service = build('calendar', 'v3', credentials=creds, cache_discovery=False)

    @staticmethod
    def _summarize(event: Dict[str, Any]) -> Dict[str, Any]:
        return {
            'id': event.get('id'),
            'summary': event.get('summary', 'No Title'),
            'start': event.get('start', {}).get('dateTime', event.get('start', {}).get('date')),
            'end': event.get('end', {}).get('dateTime', event.get('end', {}).get('date')),
            'all_day': 'date' in event.get('start', {}),
            'description': event.get('description', ''),
            'location': event.get('location', ''),
            'attendees': [a.get('email') for a in event.get('attendees', [])],
            'html_link': event.get('htmlLink', ''),
            'meetjot': (event.get('extendedProperties') or {}).get('private') or {},
        }

    def create_event(self, event_data: Dict[str, Any]) -> Dict[str, Any]:
        body = build_event_body(event_data)
        event = self.service.events().insert(calendarId='primary', body=body).execute()
        return {
            'success': True,
            'eventId': event.get('id'),
            'htmlLink': event.get('htmlLink'),
            'event_id': event.get('id'),
            'html_link': event.get('htmlLink'),
            'meetingId': event_data.get('meetingId'),
            'meetjotItemId': event_data.get('meetjotItemId'),
        }

    def list_upcoming_events(self, max_results: int = 10) -> List[Dict]:
        now = datetime.now(dt_timezone.utc).isoformat()
        result = self.service.events().list(
            calendarId='primary', timeMin=now, maxResults=max_results,
            singleEvents=True, orderBy='startTime').execute()
        return [self._summarize(e) for e in result.get('items', [])]

    def search_events(self, query: str, max_results: int = 10) -> List[Dict]:
        result = self.service.events().list(
            calendarId='primary', q=query, maxResults=max_results,
            singleEvents=True, orderBy='startTime').execute()
        return [self._summarize(e) for e in result.get('items', [])]

    def update_event(self, event_id: str, updates: Dict[str, Any]) -> Dict[str, Any]:
        if not isinstance(updates, dict):
            raise CalendarError("INVALID_INPUT", "updates must be a JSON object")
        event = self.service.events().get(calendarId='primary', eventId=event_id).execute()
        for field in ('summary', 'description', 'location'):
            if field in updates:
                event[field] = updates[field]
        if 'start_time' in updates or 'end_time' in updates or 'all_day' in updates:
            times = build_time_fields(
                updates.get('start_time') or event.get('start', {}).get('dateTime') or event.get('start', {}).get('date'),
                updates.get('end_time') or None,
                bool(updates.get('all_day', 'date' in event.get('start', {}))),
                updates.get('timezone') or None,
            )
            event.update(times)
        if 'attendees' in updates:
            event['attendees'] = [{'email': e} for e in (updates['attendees'] or []) if e]
        updated = self.service.events().update(calendarId='primary', eventId=event_id, body=event).execute()
        return {'success': True, 'eventId': updated.get('id'), 'htmlLink': updated.get('htmlLink'),
                'event_id': updated.get('id'), 'html_link': updated.get('htmlLink')}

    def delete_event(self, event_id: str) -> Dict[str, Any]:
        self.service.events().delete(calendarId='primary', eventId=event_id).execute()
        return {'success': True}


# ---------------------------------------------------------------------- #
# CLI
# ---------------------------------------------------------------------- #
ACTIONS = {"authenticate", "status", "create_event", "list_events", "update_event",
           "delete_event", "search_events", "disconnect"}

_STDIN_CACHE: Optional[str] = None


def _read_stdin() -> str:
    global _STDIN_CACHE
    if _STDIN_CACHE is None:
        try:
            data = sys.stdin.buffer.read()
            _STDIN_CACHE = data.decode("utf-8-sig") if data else ""
        except Exception:
            _STDIN_CACHE = ""
    return _STDIN_CACHE


def _resolve_args(args: List[str]) -> List[str]:
    out, used = [], False
    for a in args:
        if a == "-" and not used:
            out.append(_read_stdin().strip())
            used = True
        else:
            out.append(a)
    return out


def _json_arg(value: Optional[str], name: str) -> Any:
    if value is None or value == "":
        raise CalendarError("INVALID_INPUT", f"Missing {name}")
    try:
        return json.loads(value)
    except json.JSONDecodeError as e:
        raise CalendarError("INVALID_INPUT", f"Invalid JSON for {name}: {e}")


def _int_arg(value: Optional[str], default: int) -> int:
    try:
        return max(1, min(int(value), 250)) if value not in (None, "") else default
    except (TypeError, ValueError):
        return default


def run(argv: List[str]) -> Dict[str, Any]:
    if len(argv) < 2:
        return {"success": False, "code": "BAD_REQUEST", "error": "No action specified"}
    action = argv[1]
    if action not in ACTIONS:
        return {"success": False, "code": "BAD_REQUEST", "error": f"Unknown action: {action}"}

    args = _resolve_args(argv[2:])
    credentials_json = args[0] if len(args) > 0 else None
    token_path = args[1] if len(args) > 1 and args[1] else 'token.json'
    extra = args[2:]

    if action == 'disconnect':
        existed = os.path.exists(token_path)
        _remove_token(token_path)
        return {"success": True, "message": "Disconnected successfully" if existed else "Already disconnected"}

    if _GOOGLE_IMPORT_ERROR is not None:
        return {"success": False, "code": "DEPENDENCY_MISSING",
                "error": f"Google client libraries are not installed: {_GOOGLE_IMPORT_ERROR}"}

    try:
        if action == 'authenticate':
            try:
                load_existing_credentials(token_path)
                return {"success": True, "message": "Already authenticated"}
            except CalendarError as e:
                if e.code == "NETWORK":
                    raise
            run_interactive_auth(credentials_json, token_path)
            return {"success": True, "message": "Authentication successful"}

        creds = load_existing_credentials(token_path)  # never interactive
        if action == 'status':
            return {"success": True, "connected": True}

        cal = GoogleCalendarService(creds)
        if action == 'create_event':
            return cal.create_event(_json_arg(extra[0] if extra else None, "event data"))
        if action == 'list_events':
            return {"success": True, "events": cal.list_upcoming_events(_int_arg(extra[0] if extra else None, 10))}
        if action == 'update_event':
            if len(extra) < 2:
                raise CalendarError("INVALID_INPUT", "Missing event_id or updates")
            return cal.update_event(extra[0], _json_arg(extra[1], "updates"))
        if action == 'delete_event':
            if not extra or not extra[0]:
                raise CalendarError("INVALID_INPUT", "Missing event_id")
            return cal.delete_event(extra[0])
        if action == 'search_events':
            if not extra or not extra[0]:
                raise CalendarError("INVALID_INPUT", "Missing search query")
            return {"success": True,
                    "events": cal.search_events(extra[0], _int_arg(extra[1] if len(extra) > 1 else None, 10))}
    except CalendarError as e:
        log(f"{action} failed: {e.code}: {e.message}")
        return e.to_dict()
    except HttpError as e:
        err = _http_error(e)
        if err.code == "REAUTH_REQUIRED":
            _remove_token(token_path)
        log(f"{action} HTTP error: {err.message}")
        return err.to_dict()
    except RefreshError as e:
        _remove_token(token_path)
        return {"success": False, "code": "REAUTH_REQUIRED",
                "error": f"Google access expired or was revoked; please reconnect ({e})"}
    except NETWORK_ERRORS as e:
        return {"success": False, "code": "NETWORK", "error": f"Network error talking to Google: {e}"}
    return {"success": False, "code": "BAD_REQUEST", "error": f"Unhandled action: {action}"}


def main() -> None:
    try:
        result = run(sys.argv)
    except Exception as e:
        import traceback
        traceback.print_exc(file=sys.stderr)
        result = {"success": False, "code": "INTERNAL_ERROR", "error": str(e)}
    emit(result)
    sys.exit(0)


if __name__ == "__main__":
    main()
