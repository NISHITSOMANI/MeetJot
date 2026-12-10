"""
Jira Cloud REST client used by MeetJot.

Rules:
- Every HTTP request has a timeout (REQUEST_TIMEOUT seconds).
- Nothing in this module writes to stdout; all diagnostics go to stderr.
- Errors are raised as JiraError(code, message) so callers can report a
  machine-readable code: AUTH_FAILED | NOT_FOUND | NETWORK | HTTP_ERROR |
  INVALID_INPUT | MISSING_CREDENTIALS.
"""
import re
import sys
from typing import Any, Dict, List, Optional

import requests
from requests.auth import HTTPBasicAuth

REQUEST_TIMEOUT = 15  # seconds
MAX_PAGES = 40        # hard stop for pagination loops

# Fields that are "nice to have" on create. If Jira rejects one of them
# (not on the create screen, unknown priority, unassignable user...) we retry
# once without the offending field(s) and report a warning.
OPTIONAL_CREATE_FIELDS = ("priority", "duedate", "labels", "assignee")


def log(msg: str) -> None:
    print(f"[JiraService] {msg}", file=sys.stderr)


class JiraError(Exception):
    def __init__(self, code: str, message: str, status: Optional[int] = None, details: Any = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.details = details

    def to_dict(self) -> Dict[str, Any]:
        out = {"success": False, "code": self.code, "error": self.message}
        if self.status is not None:
            out["status"] = self.status
        return out


def _extract_error_text(response: requests.Response) -> str:
    try:
        data = response.json()
    except ValueError:
        return (response.text or "").strip()[:300] or f"HTTP {response.status_code}"
    parts: List[str] = []
    if isinstance(data, dict):
        parts.extend(str(m) for m in data.get("errorMessages") or [])
        errs = data.get("errors") or {}
        if isinstance(errs, dict):
            parts.extend(f"{k}: {v}" for k, v in errs.items())
        if not parts and data.get("message"):
            parts.append(str(data["message"]))
    return "; ".join(parts) or f"HTTP {response.status_code}"


def escape_jql_string(value: str) -> str:
    """Escape a value for use inside a double-quoted JQL string."""
    return str(value).replace("\\", "\\\\").replace('"', '\\"')


_LUCENE_SPECIAL = re.compile(r'[+\-&|!(){}\[\]^~*?:\\/"]')


def sanitize_text_search(value: str) -> str:
    """Remove Lucene operators from a free-text search term (summary ~ "...")."""
    cleaned = _LUCENE_SPECIAL.sub(" ", str(value or ""))
    return re.sub(r"\s+", " ", cleaned).strip()


_PROJECT_KEY_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,254}$")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def text_to_adf(text: str) -> Dict[str, Any]:
    """Convert plain text to Atlassian Document Format (one paragraph per line)."""
    lines = str(text or "").replace("\r\n", "\n").split("\n")
    content = []
    for line in lines:
        if line.strip():
            content.append({"type": "paragraph", "content": [{"type": "text", "text": line}]})
        else:
            content.append({"type": "paragraph", "content": []})
    # Trim trailing empty paragraphs
    while content and not content[-1]["content"]:
        content.pop()
    if not content:
        content = [{"type": "paragraph", "content": []}]
    return {"type": "doc", "version": 1, "content": content}


def normalize_labels(labels: Any) -> List[str]:
    if not labels:
        return []
    if isinstance(labels, str):
        labels = [p for p in re.split(r"[,\s]+", labels) if p]
    out: List[str] = []
    for label in labels:
        s = re.sub(r"\s+", "-", str(label).strip())
        if s and s not in out:
            out.append(s[:255])
    return out


def normalize_due_date(value: Any) -> Optional[str]:
    if not value:
        return None
    s = str(value).strip()[:10]
    return s if _DATE_RE.match(s) else None


class JiraService:
    def __init__(self, domain: str, email: str, api_token: str, timeout: int = REQUEST_TIMEOUT):
        domain = (domain or "").strip()
        if domain and domain.lower() in ("undefined", "null"):
            domain = ""
        if domain and not domain.lower().startswith("http"):
            domain = f"https://{domain}"
        self.base_url = domain.rstrip("/")
        self.timeout = timeout

        bad = (None, "", "undefined", "null")
        if email not in bad and api_token not in bad:
            self.auth = HTTPBasicAuth(email, api_token)
        else:
            self.auth = None

        self.headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "MeetJot/1.0",
        }
        self.session = requests.Session()

    # ------------------------------------------------------------------ #
    # Low-level request helper
    # ------------------------------------------------------------------ #
    def _request(self, method: str, path: str, *, params=None, json_body=None,
                 ok=(200,), allow_status=()) -> requests.Response:
        if not self.base_url:
            raise JiraError("MISSING_CREDENTIALS", "Jira domain is not configured.")
        if self.auth is None:
            raise JiraError("MISSING_CREDENTIALS", "Jira email or API token is not configured.")
        url = path if path.startswith("http") else f"{self.base_url}{path}"
        try:
            response = self.session.request(
                method, url, headers=self.headers, auth=self.auth,
                params=params, json=json_body, timeout=self.timeout,
                allow_redirects=True,
            )
        except requests.exceptions.Timeout:
            raise JiraError("NETWORK", f"Timed out after {self.timeout}s contacting {self.base_url}")
        except requests.exceptions.SSLError as e:
            raise JiraError("NETWORK", f"SSL error contacting {self.base_url}: {e}")
        except requests.exceptions.ConnectionError:
            raise JiraError("NETWORK", f"Could not connect to {self.base_url}. Check the domain and your network.")
        except requests.exceptions.RequestException as e:
            raise JiraError("NETWORK", f"Request failed: {e}")

        log(f"{method} {path} -> {response.status_code}")
        if response.status_code in ok or response.status_code in allow_status:
            return response
        if response.status_code in (401, 403):
            raise JiraError("AUTH_FAILED",
                            "Jira rejected the credentials (check the account email and API token)."
                            if response.status_code == 401 else
                            f"Permission denied: {_extract_error_text(response)}",
                            response.status_code)
        if response.status_code == 404:
            raise JiraError("NOT_FOUND", f"Not found: {_extract_error_text(response)}", 404)
        raise JiraError("HTTP_ERROR", _extract_error_text(response), response.status_code)

    @staticmethod
    def _json(response: requests.Response) -> Any:
        try:
            return response.json()
        except ValueError:
            ctype = response.headers.get("Content-Type", "")
            raise JiraError("NOT_FOUND" if "html" in ctype else "HTTP_ERROR",
                            "Unexpected non-JSON response from Jira (is the domain correct?)",
                            response.status_code)

    # ------------------------------------------------------------------ #
    # Validation
    # ------------------------------------------------------------------ #
    def validate(self) -> Dict[str, Any]:
        """GET /myself - raises JiraError if credentials/domain are wrong."""
        try:
            response = self._request("GET", "/rest/api/3/myself")
        except JiraError as e:
            if e.code == "NOT_FOUND":
                e.message = f"Jira site not found at {self.base_url}. Check the domain."
            raise
        data = self._json(response)
        if not isinstance(data, dict) or not data.get("accountId"):
            # Anonymous / non-Jira response
            raise JiraError("AUTH_FAILED", "Jira did not return an authenticated user for these credentials.")
        return {
            "accountId": data.get("accountId"),
            "displayName": data.get("displayName", ""),
            "emailAddress": data.get("emailAddress", ""),
        }

    # ------------------------------------------------------------------ #
    # Search
    # ------------------------------------------------------------------ #
    def search_issues(self, jql: str, max_results: int = 10) -> List[Dict]:
        """Search issues with the enhanced JQL endpoint (/rest/api/3/search/jql)."""
        body = {
            "jql": jql,
            "fields": ["summary", "status", "assignee", "priority", "duedate"],
            "maxResults": max(1, min(int(max_results or 10), 100)),
        }
        response = self._request("POST", "/rest/api/3/search/jql", json_body=body)
        data = self._json(response)
        return data.get("issues", []) if isinstance(data, dict) else []

    # ------------------------------------------------------------------ #
    # Create
    # ------------------------------------------------------------------ #
    def create_issue(self, project_key: str, summary: str, description: str = "",
                     priority: Optional[str] = None, due_date: Optional[str] = None,
                     issue_type: str = "Task", assignee_account_id: Optional[str] = None,
                     labels: Any = None) -> Dict[str, Any]:
        project_key = (project_key or "").strip()
        summary = (summary or "").strip().replace("\n", " ")
        if not project_key:
            raise JiraError("INVALID_INPUT", "A project is required.")
        if not summary:
            raise JiraError("INVALID_INPUT", "A summary is required.")

        issue_type = str(issue_type or "Task").strip() or "Task"
        fields: Dict[str, Any] = {
            "project": {"key": project_key},
            "summary": summary[:255],
            "description": text_to_adf(description or ""),
            "issuetype": {"id": issue_type} if issue_type.isdigit() else {"name": issue_type},
        }
        if priority:
            fields["priority"] = {"id": str(priority)} if str(priority).isdigit() else {"name": str(priority)}
        due = normalize_due_date(due_date)
        if due:
            fields["duedate"] = due
        norm_labels = normalize_labels(labels)
        if norm_labels:
            fields["labels"] = norm_labels
        if assignee_account_id:
            fields["assignee"] = {"accountId": str(assignee_account_id)}

        warnings: List[str] = []
        for attempt in range(3):
            response = self._request("POST", "/rest/api/3/issue", json_body={"fields": fields},
                                     ok=(201, 200), allow_status=(400,))
            if response.status_code in (200, 201):
                data = self._json(response)
                key = data.get("key")
                return {
                    "success": True,
                    "key": key,
                    "id": data.get("id"),
                    "url": f"{self.base_url}/browse/{key}" if key else None,
                    "warnings": warnings,
                }
            # 400: see if an optional field is the culprit
            try:
                err = response.json()
            except ValueError:
                err = {}
            errors = err.get("errors") if isinstance(err, dict) else None
            errors = errors if isinstance(errors, dict) else {}
            message = _extract_error_text(response)
            offending = [f for f in OPTIONAL_CREATE_FIELDS if f in fields and (
                f in errors or (f == "priority" and "priority" in message.lower()))]
            if not offending or attempt == 2:
                raise JiraError("HTTP_ERROR", f"Jira rejected the issue: {message}", 400)
            for f in offending:
                reason = errors.get(f) or message
                warnings.append(f"{f} not set: {reason}")
                log(f"Retrying create without '{f}' ({reason})")
                fields.pop(f, None)
        raise JiraError("HTTP_ERROR", "Jira rejected the issue.", 400)

    # ------------------------------------------------------------------ #
    # Update / comment / transitions
    # ------------------------------------------------------------------ #
    def update_issue(self, issue_key: str, updates: Dict[str, Any]) -> Dict[str, Any]:
        fields: Dict[str, Any] = {}
        if "summary" in updates:
            fields["summary"] = updates["summary"]
        if "description" in updates:
            fields["description"] = text_to_adf(updates["description"])
        assignee = updates.get("assigneeAccountId", updates.get("assignee"))
        if assignee is not None:
            fields["assignee"] = {"accountId": assignee} if assignee else None
        if updates.get("priority"):
            p = str(updates["priority"])
            fields["priority"] = {"id": p} if p.isdigit() else {"name": p}
        due = updates.get("dueDate", updates.get("duedate"))
        if due is not None:
            fields["duedate"] = normalize_due_date(due)
        if "labels" in updates:
            fields["labels"] = normalize_labels(updates["labels"])
        self._request("PUT", f"/rest/api/3/issue/{issue_key}", json_body={"fields": fields}, ok=(204, 200))
        return {"success": True, "key": issue_key, "url": f"{self.base_url}/browse/{issue_key}"}

    def add_comment(self, issue_key: str, comment_text: str) -> Dict:
        response = self._request("POST", f"/rest/api/3/issue/{issue_key}/comment",
                                 json_body={"body": text_to_adf(comment_text)}, ok=(201,))
        return self._json(response)

    def get_transitions(self, issue_key: str) -> List[Dict]:
        response = self._request("GET", f"/rest/api/3/issue/{issue_key}/transitions")
        return self._json(response).get("transitions", [])

    def transition_issue(self, issue_key: str, transition_id: str) -> None:
        self._request("POST", f"/rest/api/3/issue/{issue_key}/transitions",
                      json_body={"transition": {"id": transition_id}}, ok=(204,))

    # ------------------------------------------------------------------ #
    # Users
    # ------------------------------------------------------------------ #
    def find_user(self, query: str) -> List[Dict]:
        response = self._request("GET", "/rest/api/3/user/search", params={"query": query})
        data = self._json(response)
        return data if isinstance(data, list) else []

    def assign_issue(self, issue_key: str, account_id: str) -> None:
        self._request("PUT", f"/rest/api/3/issue/{issue_key}/assignee",
                      json_body={"accountId": account_id}, ok=(204,))

    def get_project_users(self, project_key: Optional[str] = None) -> List[Dict]:
        """All assignable users for a project (follows pagination)."""
        users: List[Dict] = []
        page_size = 100
        start = 0
        for _ in range(MAX_PAGES):
            params = {"startAt": start, "maxResults": page_size}
            if project_key:
                params["project"] = project_key
            response = self._request("GET", "/rest/api/3/user/assignable/search", params=params)
            batch = self._json(response)
            if not isinstance(batch, list) or not batch:
                break
            users.extend(batch)
            if len(batch) < page_size:
                break
            start += len(batch)
        # Drop bots/apps; keep real (atlassian/customer) accounts
        return [u for u in users if u.get("accountType", "atlassian") != "app"]

    def get_users_for_projects(self, project_keys: List[str]) -> List[Dict]:
        unique: Dict[str, Dict] = {}
        for key in project_keys:
            if not key:
                continue
            for user in self.get_project_users(key):
                account_id = user.get("accountId")
                if account_id and account_id not in unique:
                    unique[account_id] = user
        return list(unique.values())

    # ------------------------------------------------------------------ #
    # Metadata
    # ------------------------------------------------------------------ #
    def get_projects(self) -> List[Dict]:
        """All accessible projects via paginated /rest/api/3/project/search."""
        projects: List[Dict] = []
        start = 0
        page_size = 50
        try:
            for _ in range(MAX_PAGES):
                response = self._request("GET", "/rest/api/3/project/search",
                                         params={"startAt": start, "maxResults": page_size})
                data = self._json(response)
                values = data.get("values", []) if isinstance(data, dict) else []
                projects.extend(values)
                if not values or data.get("isLast", True):
                    break
                start += len(values)
            return projects
        except JiraError as e:
            if e.code != "NOT_FOUND":
                raise
            # Older/self-hosted instances without /project/search
            log("project/search not available; falling back to /rest/api/2/project")
            response = self._request("GET", "/rest/api/2/project")
            data = self._json(response)
            return data if isinstance(data, list) else []

    def get_issue_types(self, project_key: str) -> List[Dict]:
        response = self._request("GET", f"/rest/api/3/project/{project_key}")
        data = self._json(response)
        types = data.get("issueTypes", []) if isinstance(data, dict) else []
        log(f"Found {len(types)} issue types for {project_key}")
        return types

    def get_priorities(self) -> List[Dict]:
        response = self._request("GET", "/rest/api/3/priority")
        data = self._json(response)
        return data if isinstance(data, list) else []


def is_valid_project_key(key: str) -> bool:
    return bool(key) and bool(_PROJECT_KEY_RE.match(key))
