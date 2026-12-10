"""Database models for storing meeting records.

One row per meeting. main.js creates the row when a recording stops
(status='processing') and the pipeline UPDATES that same row when it finishes.
"""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import Column, DateTime, Integer, String, Text, create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

Base = declarative_base()

VALID_STATUSES = {"recording", "processing", "completed", "failed", "cancelled"}


def _utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)  # stored naive, always UTC


class Meeting(Base):
    """Meeting record."""
    __tablename__ = 'meetings'

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_name = Column(String(255), nullable=False)
    mic_audio_path = Column(String(512), nullable=True)
    system_audio_path = Column(String(512), nullable=True)
    created_at = Column(DateTime, default=_utcnow)          # UTC (naive in SQLite)
    duration = Column(Integer, nullable=True)                # seconds of audio
    status = Column(String(50), default='completed')         # processing | completed | failed | cancelled
    transcript_json = Column(Text, nullable=True)
    decision_output_json = Column(Text, nullable=True)
    payloads_json = Column(Text, nullable=True)
    # Added in schema v2 (migrated in place, see _migrate)
    job_id = Column(String(64), nullable=True)
    job_dir = Column(String(512), nullable=True)
    started_at = Column(String(64), nullable=True)           # ISO-8601 with offset (meeting local time)
    error = Column(Text, nullable=True)
    pushed_items_json = Column(Text, nullable=True)          # {"item-1": {"target": "jira", "key": "...", "url": "..."}}
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow)

    def __repr__(self):
        return f"<Meeting(id={self.id}, name='{self.session_name}', status='{self.status}')>"


def get_database_path():
    """Database file in the Electron userData directory (%APPDATA%\\meet-jot)."""
    override = os.getenv('MEETJOT_DB_PATH')
    if override:
        Path(override).parent.mkdir(parents=True, exist_ok=True)
        return override
    app_data_dir = Path(os.getenv('APPDATA', os.path.expanduser('~'))) / 'meet-jot'
    app_data_dir.mkdir(parents=True, exist_ok=True)
    return str(app_data_dir / 'meetings.db')


_ENGINE = None
_SESSION_FACTORY = None


def _migrate(engine):
    """Add columns introduced after the first release (create_all never alters tables)."""
    inspector = inspect(engine)
    if 'meetings' not in inspector.get_table_names():
        return
    existing = {col['name'] for col in inspector.get_columns('meetings')}
    wanted = {
        'transcript_json': 'TEXT',
        'decision_output_json': 'TEXT',
        'payloads_json': 'TEXT',
        'status': "VARCHAR(50) DEFAULT 'completed'",
        'job_id': 'VARCHAR(64)',
        'job_dir': 'VARCHAR(512)',
        'started_at': 'VARCHAR(64)',
        'error': 'TEXT',
        'pushed_items_json': 'TEXT',
        'updated_at': 'DATETIME',
    }
    with engine.begin() as conn:
        for name, ddl in wanted.items():
            if name not in existing:
                conn.execute(text(f'ALTER TABLE meetings ADD COLUMN {name} {ddl}'))


def init_database():
    """Initialize the database (create + migrate) once per process."""
    global _ENGINE, _SESSION_FACTORY
    if _ENGINE is None:
        db_path = get_database_path()
        _ENGINE = create_engine(f'sqlite:///{db_path}', echo=False, connect_args={'timeout': 30})
        Base.metadata.create_all(_ENGINE)
        _migrate(_ENGINE)
        _SESSION_FACTORY = sessionmaker(bind=_ENGINE)
    return _ENGINE


def get_session():
    init_database()
    return _SESSION_FACTORY()


def _iso_utc(dt):
    if not dt:
        return None
    return dt.replace(tzinfo=timezone.utc).isoformat().replace('+00:00', 'Z')


def _to_dict(m):
    return {
        'id': m.id,
        'session_name': m.session_name,
        'mic_audio_path': m.mic_audio_path,
        'system_audio_path': m.system_audio_path,
        'created_at': _iso_utc(m.created_at),
        'updated_at': _iso_utc(m.updated_at),
        'started_at': m.started_at,
        'duration': m.duration,
        'status': m.status,
        'error': m.error,
        'job_id': m.job_id,
        'job_dir': m.job_dir,
        'transcript_json': m.transcript_json,
        'decision_output_json': m.decision_output_json,
        'payloads_json': m.payloads_json,
        'pushed_items_json': m.pushed_items_json,
    }


def create_meeting(session_name, mic_audio_path=None, system_audio_path=None, duration=None,
                   transcript_json=None, decision_output_json=None, payloads_json=None,
                   status='completed', job_id=None, job_dir=None, started_at=None, error=None):
    """Create a meeting row and return its id."""
    if status not in VALID_STATUSES:
        raise ValueError(f'invalid status: {status}')
    session = get_session()
    try:
        meeting = Meeting(
            session_name=session_name or 'Untitled Session',
            mic_audio_path=mic_audio_path,
            system_audio_path=system_audio_path,
            duration=duration,
            status=status,
            transcript_json=transcript_json,
            decision_output_json=decision_output_json,
            payloads_json=payloads_json,
            job_id=job_id,
            job_dir=job_dir,
            started_at=started_at,
            error=error,
        )
        session.add(meeting)
        session.commit()
        return meeting.id
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


UPDATABLE_FIELDS = {
    'session_name', 'mic_audio_path', 'system_audio_path', 'duration', 'status',
    'transcript_json', 'decision_output_json', 'payloads_json', 'job_id', 'job_dir',
    'started_at', 'error',
}


def update_meeting(meeting_id, **fields):
    """Update fields of an existing meeting. Returns True if the row existed."""
    unknown = set(fields) - UPDATABLE_FIELDS
    if unknown:
        raise ValueError(f'unknown fields: {sorted(unknown)}')
    if 'status' in fields and fields['status'] not in VALID_STATUSES:
        raise ValueError(f"invalid status: {fields['status']}")
    session = get_session()
    try:
        meeting = session.query(Meeting).filter_by(id=int(meeting_id)).first()
        if not meeting:
            return False
        for key, value in fields.items():
            setattr(meeting, key, value)
        meeting.updated_at = _utcnow()
        session.commit()
        return True
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def mark_item_pushed(meeting_id, item_id, target, key=None, url=None):
    """Record that an extracted item was pushed to Jira/Calendar (idempotency)."""
    session = get_session()
    try:
        meeting = session.query(Meeting).filter_by(id=int(meeting_id)).first()
        if not meeting:
            return False
        try:
            pushed = json.loads(meeting.pushed_items_json) if meeting.pushed_items_json else {}
        except (TypeError, ValueError):
            pushed = {}
        pushed[str(item_id)] = {
            'target': target,
            'key': key,
            'url': url,
            'pushed_at': _iso_utc(_utcnow()),
        }
        meeting.pushed_items_json = json.dumps(pushed)
        meeting.updated_at = _utcnow()
        session.commit()
        return True
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def get_all_meetings():
    session = get_session()
    try:
        meetings = session.query(Meeting).order_by(Meeting.created_at.desc()).all()
        return [_to_dict(m) for m in meetings]
    finally:
        session.close()


def get_meeting_by_id(meeting_id):
    session = get_session()
    try:
        meeting = session.query(Meeting).filter_by(id=int(meeting_id)).first()
        return _to_dict(meeting) if meeting else None
    finally:
        session.close()


def fail_stale_processing():
    """On app start, meetings stuck in 'processing' (app quit mid-run) become 'failed'."""
    session = get_session()
    try:
        stale = session.query(Meeting).filter(Meeting.status.in_(['processing', 'recording'])).all()
        for m in stale:
            m.status = 'failed'
            m.error = m.error or 'Processing was interrupted (the app was closed). Use Re-process to try again.'
            m.updated_at = _utcnow()
        session.commit()
        return [m.id for m in stale]
    finally:
        session.close()
