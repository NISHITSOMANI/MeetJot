#!/usr/bin/env python3
"""JSON command interface to the meetings database, used by main.js.

Usage:  python db_cli.py            (reads one JSON command object from stdin)
Prints exactly one JSON object on stdout; logs go to stderr.

Commands:
  {"cmd": "create", "session_name": ..., "status": "processing", "job_id": ..., "job_dir": ...,
   "started_at": ..., "duration": ..., "mic_audio_path": ..., "system_audio_path": ...}
  {"cmd": "update", "id": 1, "fields": {...}, "files": {"transcript_json": "<path>", ...}}
  {"cmd": "get", "id": 1}
  {"cmd": "list"}
  {"cmd": "mark_pushed", "id": 1, "item_id": "item-1", "target": "jira", "key": "PROJ-1", "url": "..."}
  {"cmd": "fail_stale"}
"""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from models import (  # noqa: E402
    create_meeting, fail_stale_processing, get_all_meetings, get_database_path,
    get_meeting_by_id, mark_item_pushed, update_meeting,
)

FILE_FIELDS = {'transcript_json', 'decision_output_json', 'payloads_json'}


def _read_files(files):
    out = {}
    for field, path in (files or {}).items():
        if field not in FILE_FIELDS:
            raise ValueError(f'unsupported file field: {field}')
        if path and os.path.exists(path):
            with open(path, 'r', encoding='utf-8') as fh:
                out[field] = fh.read()
    return out


def handle(cmd):
    action = cmd.get('cmd')
    if action == 'create':
        fields = {k: cmd.get(k) for k in (
            'session_name', 'mic_audio_path', 'system_audio_path', 'duration', 'status',
            'job_id', 'job_dir', 'started_at', 'error') if k in cmd}
        meeting_id = create_meeting(**fields)
        return {'success': True, 'meeting_id': meeting_id, 'database_path': get_database_path()}
    if action == 'update':
        fields = dict(cmd.get('fields') or {})
        fields.update(_read_files(cmd.get('files')))
        ok = update_meeting(cmd['id'], **fields)
        return {'success': ok, 'meeting_id': cmd['id'], **({} if ok else {'error': 'meeting not found'})}
    if action == 'get':
        meeting = get_meeting_by_id(cmd['id'])
        return {'success': meeting is not None, 'meeting': meeting, **({} if meeting else {'error': 'meeting not found'})}
    if action == 'list':
        return {'success': True, 'meetings': get_all_meetings()}
    if action == 'mark_pushed':
        ok = mark_item_pushed(cmd['id'], cmd['item_id'], cmd['target'], cmd.get('key'), cmd.get('url'))
        return {'success': ok}
    if action == 'fail_stale':
        return {'success': True, 'failed_ids': fail_stale_processing()}
    return {'success': False, 'error': f'unknown cmd: {action}'}


def main():
    try:
        raw = sys.stdin.read()
        cmd = json.loads(raw) if raw.strip() else {}
        result = handle(cmd)
    except Exception as exc:  # report, don't crash with a traceback on stdout
        print(f'[db_cli] error: {exc!r}', file=sys.stderr)
        result = {'success': False, 'error': str(exc)}
    sys.stdout.write(json.dumps(result) + '\n')
    sys.stdout.flush()


if __name__ == '__main__':
    main()
