"""
Jira Dashboard Service - CLI used by Electron main to talk to Jira.

Output contract: EXACTLY ONE JSON object on stdout; all logs on stderr;
exit code 0 for every handled outcome (success or error) so the caller can
always parse stdout.

Usage (positional):
    dashboard_service.py <action> <domain> <email> <api_token> [args...]

    validate
    fetch_projects
    fetch_users        [project_key | JSON array of keys]
    fetch_issue_types  <project_key>
    fetch_priorities
    search_issues      <project_key> [keyword]
    create_issue       <issue_json>
    update_issue       <issue_key> <updates_json>

Any positional argument may be "-", in which case its value is read from
stdin (JSON for *_json args, plain text otherwise). Only one "-" per call.

Full-stdin mode (keeps the API token out of the process list):
    dashboard_service.py <action> -
    stdin: {"domain": ..., "email": ..., "apiToken": ..., "projectKey": ...,
            "keyword": ..., "issueData": {...}, "issueKey": ..., "updates": {...}}

Error shape: {"success": false, "code": "<CODE>", "error": "<message>"}
Codes: AUTH_FAILED, NOT_FOUND, NETWORK, HTTP_ERROR, INVALID_INPUT,
       MISSING_CREDENTIALS, BAD_REQUEST, INTERNAL_ERROR
"""
import json
import os
import sys
from typing import Any, Dict, List, Optional

# Keep stdout clean: anything printed by libraries goes to stderr; only
# emit() writes to the real stdout.
_REAL_STDOUT = sys.stdout
sys.stdout = sys.stderr
_EMITTED = False

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

try:
    from service import (JiraService, JiraError, escape_jql_string,  # noqa: E402
                         sanitize_text_search, is_valid_project_key)
    _IMPORT_ERROR = None
except Exception as _e:  # pragma: no cover - dependency problems
    _IMPORT_ERROR = _e


def emit(obj: Dict[str, Any]) -> None:
    global _EMITTED
    if _EMITTED:
        print(f"[dashboard_service] suppressed extra output: {obj}", file=sys.stderr)
        return
    _EMITTED = True
    _REAL_STDOUT.write(json.dumps(obj, default=str) + "\n")
    _REAL_STDOUT.flush()


def fail(code: str, error: str, **extra) -> Dict[str, Any]:
    out = {"success": False, "code": code, "error": error}
    out.update(extra)
    return out


ACTIONS = {
    "validate", "fetch_projects", "fetch_users", "fetch_issue_types",
    "fetch_priorities", "search_issues", "create_issue", "update_issue",
}


# ---------------------------------------------------------------------- #
# Argument handling
# ---------------------------------------------------------------------- #
_STDIN_CACHE: Optional[str] = None


def read_stdin() -> str:
    global _STDIN_CACHE
    if _STDIN_CACHE is None:
        try:
            data = sys.stdin.buffer.read()
            _STDIN_CACHE = data.decode("utf-8-sig") if data else ""
        except Exception:
            _STDIN_CACHE = ""
    return _STDIN_CACHE


def parse_json_arg(value: Any, name: str) -> Any:
    if isinstance(value, (dict, list)):
        return value
    if value is None or value == "":
        raise ValueError(f"Missing {name}")
    try:
        return json.loads(value)
    except json.JSONDecodeError as e:
        raise ValueError(f"Invalid JSON for {name}: {e}")


def build_request(argv: List[str]) -> Dict[str, Any]:
    """Normalise argv / stdin into a request dict."""
    action = argv[1]
    rest = argv[2:]

    if len(rest) == 1 and rest[0] == "-":
        payload = parse_json_arg(read_stdin(), "stdin payload")
        if not isinstance(payload, dict):
            raise ValueError("stdin payload must be a JSON object")
        req = dict(payload)
        req["action"] = action
        req.setdefault("apiToken", payload.get("api_token"))
        req.setdefault("projectKey", payload.get("project_key"))
        req.setdefault("issueData", payload.get("issue_data"))
        req.setdefault("issueKey", payload.get("issue_key"))
        return req

    # Positional mode. Substitute a single "-" with stdin.
    used_stdin = False
    resolved = []
    for arg in rest:
        if arg == "-" and not used_stdin:
            resolved.append(read_stdin().strip())
            used_stdin = True
        else:
            resolved.append(arg)

    if len(resolved) < 3:
        raise LookupError("Missing Jira credentials (expected: domain email api_token)")

    req: Dict[str, Any] = {
        "action": action,
        "domain": resolved[0],
        "email": resolved[1],
        "apiToken": resolved[2],
    }
    extra = resolved[3:]
    if action in ("fetch_users", "fetch_issue_types"):
        req["projectKey"] = extra[0] if extra else None
    elif action == "search_issues":
        req["projectKey"] = extra[0] if extra else None
        req["keyword"] = extra[1] if len(extra) > 1 else None
    elif action == "create_issue":
        req["issueData"] = extra[0] if extra else None
    elif action == "update_issue":
        req["issueKey"] = extra[0] if extra else None
        req["updates"] = extra[1] if len(extra) > 1 else None
    return req


def parse_project_keys(value: Any) -> Any:
    """Accept a key, a JSON array string, or a list."""
    if isinstance(value, list):
        return [str(v) for v in value if v]
    if isinstance(value, str):
        s = value.strip()
        if s.startswith("[") and s.endswith("]"):
            try:
                return [str(v) for v in json.loads(s) if v]
            except json.JSONDecodeError:
                return s
        return s or None
    return None


# ---------------------------------------------------------------------- #
# Actions
# ---------------------------------------------------------------------- #
def act_validate(jira: "JiraService", req: Dict[str, Any]) -> Dict[str, Any]:
    user = jira.validate()
    return {"success": True, "user": user}


def act_fetch_projects(jira, req):
    user = jira.validate()  # distinguishes bad credentials from "0 projects"
    projects = jira.get_projects()
    return {
        "success": True,
        "user": user,
        "projects": [
            {"key": p.get("key"), "name": p.get("name"), "id": p.get("id")}
            for p in projects if p.get("key")
        ],
    }


def act_fetch_users(jira, req):
    keys = parse_project_keys(req.get("projectKey"))
    if isinstance(keys, list):
        users = jira.get_users_for_projects(keys) if keys else []
    else:
        users = jira.get_project_users(keys)
    return {
        "success": True,
        "users": [
            {
                "accountId": u.get("accountId"),
                "displayName": u.get("displayName", ""),
                "emailAddress": u.get("emailAddress", ""),
                "avatarUrl": (u.get("avatarUrls") or {}).get("48x48", ""),
            }
            for u in users if u.get("accountId")
        ],
    }


def act_fetch_issue_types(jira, req):
    key = (req.get("projectKey") or "").strip()
    if not key:
        return fail("INVALID_INPUT", "Missing project_key")
    types = jira.get_issue_types(key)
    return {
        "success": True,
        "issueTypes": [
            {
                "id": t.get("id"),
                "name": t.get("name"),
                "description": t.get("description", ""),
                "iconUrl": t.get("iconUrl", ""),
                "subtask": bool(t.get("subtask")),
            }
            for t in types
        ],
    }


def act_fetch_priorities(jira, req):
    return {
        "success": True,
        "priorities": [
            {"id": p.get("id"), "name": p.get("name"), "iconUrl": p.get("iconUrl", "")}
            for p in jira.get_priorities()
        ],
    }


def act_search_issues(jira, req):
    key = (req.get("projectKey") or "").strip()
    if not is_valid_project_key(key):
        return fail("INVALID_INPUT", "Missing or invalid project_key")
    jql = f'project = "{escape_jql_string(key)}"'
    keyword = sanitize_text_search(req.get("keyword") or "")
    if keyword:
        jql += f' AND summary ~ "{escape_jql_string(keyword)}"'
    jql += " ORDER BY created DESC"
    issues = jira.search_issues(jql, max_results=10)
    out = []
    for issue in issues:
        f = issue.get("fields") or {}
        out.append({
            "key": issue.get("key"),
            "summary": f.get("summary", ""),
            "status": (f.get("status") or {}).get("name", ""),
            "assignee": (f.get("assignee") or {}).get("displayName", "Unassigned"),
            "priority": (f.get("priority") or {}).get("name", "None"),
            "url": f"{jira.base_url}/browse/{issue.get('key')}",
        })
    return {"success": True, "issues": out}


def act_create_issue(jira, req):
    data = parse_json_arg(req.get("issueData"), "issue data")
    if not isinstance(data, dict):
        return fail("INVALID_INPUT", "issue data must be a JSON object")
    result = jira.create_issue(
        project_key=data.get("project") or data.get("projectKey") or "",
        summary=data.get("summary") or "",
        description=data.get("description") or "",
        priority=data.get("priority") or None,
        due_date=data.get("dueDate") or data.get("duedate"),
        issue_type=data.get("issueType") or "Task",
        assignee_account_id=data.get("assigneeAccountId") or data.get("assignee") or None,
        labels=data.get("labels"),
    )
    # Echo identifiers so the caller can record the push
    if data.get("meetjotItemId") is not None:
        result["meetjotItemId"] = data.get("meetjotItemId")
    if data.get("meetingId") is not None:
        result["meetingId"] = data.get("meetingId")
    # Back-compat: older renderer code read result.issue.key
    result["issue"] = {"key": result.get("key"), "id": result.get("id"), "self": result.get("url")}
    return result


def act_update_issue(jira, req):
    key = (req.get("issueKey") or "").strip()
    if not key:
        return fail("INVALID_INPUT", "Missing issue_key")
    updates = parse_json_arg(req.get("updates"), "updates")
    if not isinstance(updates, dict):
        return fail("INVALID_INPUT", "updates must be a JSON object")
    result = jira.update_issue(key, updates)
    result["message"] = f"Issue {key} updated successfully"
    return result


HANDLERS = {
    "validate": act_validate,
    "fetch_projects": act_fetch_projects,
    "fetch_users": act_fetch_users,
    "fetch_issue_types": act_fetch_issue_types,
    "fetch_priorities": act_fetch_priorities,
    "search_issues": act_search_issues,
    "create_issue": act_create_issue,
    "update_issue": act_update_issue,
}


def run(argv: List[str]) -> Dict[str, Any]:
    if _IMPORT_ERROR is not None:
        return fail("INTERNAL_ERROR", f"Failed to load Jira client: {_IMPORT_ERROR}")
    if len(argv) < 2:
        return fail("BAD_REQUEST", "No action specified")
    action = argv[1]
    if action not in HANDLERS:
        return fail("BAD_REQUEST", f"Unknown action: {action}")
    try:
        req = build_request(argv)
    except LookupError as e:
        return fail("MISSING_CREDENTIALS", str(e))
    except ValueError as e:
        return fail("INVALID_INPUT", str(e))

    jira = JiraService(req.get("domain") or "", req.get("email") or "", req.get("apiToken") or "")
    try:
        return HANDLERS[action](jira, req)
    except JiraError as e:
        print(f"[dashboard_service] {action} failed: {e.code}: {e.message}", file=sys.stderr)
        return e.to_dict()
    except ValueError as e:
        return fail("INVALID_INPUT", str(e))


def main() -> None:
    try:
        result = run(sys.argv)
    except Exception as e:  # last-resort guard: still exactly one JSON
        import traceback
        traceback.print_exc(file=sys.stderr)
        result = fail("INTERNAL_ERROR", str(e))
    emit(result)
    sys.exit(0)


if __name__ == "__main__":
    main()
