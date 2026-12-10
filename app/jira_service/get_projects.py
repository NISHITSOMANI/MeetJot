"""
Developer helper: list the Jira project keys visible to a set of credentials.

Usage:
    get_projects.py <domain> <email> <api_token>
    get_projects.py -          (stdin: {"domain":..., "email":..., "apiToken":...})
or set JIRA_DOMAIN / JIRA_EMAIL / JIRA_API_TOKEN in the environment.

Prints exactly one JSON object on stdout; logs go to stderr; exit code 0.
Never hard-code credentials in this file.
"""
import json
import os
import sys

_REAL_STDOUT = sys.stdout
sys.stdout = sys.stderr
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from service import JiraService, JiraError  # noqa: E402


def _creds():
    args = sys.argv[1:]
    if args == ["-"]:
        data = json.loads(sys.stdin.read() or "{}")
        return data.get("domain"), data.get("email"), data.get("apiToken") or data.get("api_token")
    if len(args) >= 3:
        return args[0], args[1], args[2]
    return os.environ.get("JIRA_DOMAIN"), os.environ.get("JIRA_EMAIL"), os.environ.get("JIRA_API_TOKEN")


def main():
    try:
        domain, email, token = _creds()
        jira = JiraService(domain or "", email or "", token or "")
        jira.validate()
        projects = jira.get_projects()
        result = {"success": True,
                  "projects": [{"key": p.get("key"), "name": p.get("name"), "id": p.get("id")} for p in projects]}
    except JiraError as e:
        result = e.to_dict()
    except Exception as e:
        result = {"success": False, "code": "INTERNAL_ERROR", "error": str(e)}
    _REAL_STDOUT.write(json.dumps(result) + "\n")
    _REAL_STDOUT.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
