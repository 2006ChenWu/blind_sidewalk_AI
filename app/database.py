# -*- coding: utf-8 -*-
import sqlite3
import json
import threading
from pathlib import Path
from .config import DATA_DIR

DB_PATH = DATA_DIR / 'recordings.db'
_lock = threading.Lock()


def _conn():
    c = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    return c


def init_db():
    DATA_DIR.mkdir(exist_ok=True)
    with _lock:
        db = _conn()
        db.execute('''
            CREATE TABLE IF NOT EXISTS recordings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                original_path TEXT NOT NULL,
                duration REAL,
                total_frames INTEGER DEFAULT 0,
                fps REAL,
                width INTEGER,
                height INTEGER,
                status TEXT DEFAULT 'pending',
                summary TEXT,
                created_at TEXT DEFAULT (datetime('now','localtime'))
            )
        ''')
        db.execute('''
            CREATE TABLE IF NOT EXISTS detection_frames (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                recording_id INTEGER NOT NULL,
                frame_index INTEGER NOT NULL,
                result_json TEXT NOT NULL,
                FOREIGN KEY (recording_id) REFERENCES recordings(id) ON DELETE CASCADE
            )
        ''')
        db.execute('''
            CREATE INDEX IF NOT EXISTS idx_frames_recording
            ON detection_frames(recording_id, frame_index)
        ''')
        db.commit()
        db.close()


def create_recording(filename, original_path):
    with _lock:
        db = _conn()
        cur = db.execute(
            'INSERT INTO recordings (filename, original_path) VALUES (?, ?)',
            (filename, original_path)
        )
        rec_id = cur.lastrowid
        db.commit()
        db.close()
        return rec_id


def update_recording(rec_id, **kwargs):
    allowed = {'duration', 'total_frames', 'fps',
               'width', 'height', 'status', 'summary'}
    updates = {k: v for k, v in kwargs.items() if k in allowed}
    if not updates:
        return
    set_clause = ', '.join(f'{k}=?' for k in updates)
    vals = list(updates.values()) + [rec_id]
    with _lock:
        db = _conn()
        db.execute(f'UPDATE recordings SET {set_clause} WHERE id=?', vals)
        db.commit()
        db.close()


def get_recordings(limit=20):
    with _lock:
        db = _conn()
        rows = db.execute(
            'SELECT * FROM recordings ORDER BY created_at DESC LIMIT ?', (limit,)
        ).fetchall()
        db.close()
        return [dict(r) for r in rows]


def get_recording(rec_id):
    with _lock:
        db = _conn()
        row = db.execute('SELECT * FROM recordings WHERE id=?', (rec_id,)).fetchone()
        db.close()
        return dict(row) if row else None


def delete_recording(rec_id):
    rec = get_recording(rec_id)
    if not rec:
        return False
    orig = rec.get('original_path')
    if orig and Path(orig).exists():
        Path(orig).unlink(missing_ok=True)
    with _lock:
        db = _conn()
        db.execute('DELETE FROM detection_frames WHERE recording_id=?', (rec_id,))
        db.execute('DELETE FROM recordings WHERE id=?', (rec_id,))
        db.commit()
        db.close()
    return True


def save_detection_frames(rec_id, frames):
    """frames: list of dicts with 'frame_index' and 'result' (already JSON string)."""
    with _lock:
        db = _conn()
        db.execute('DELETE FROM detection_frames WHERE recording_id=?', (rec_id,))
        rows = [(rec_id, f['frame_index'], f['result']) for f in frames]
        db.executemany(
            'INSERT INTO detection_frames (recording_id, frame_index, result_json) VALUES (?, ?, ?)',
            rows
        )
        db.commit()
        db.close()


def get_detection_frames(rec_id):
    with _lock:
        db = _conn()
        rows = db.execute(
            'SELECT frame_index, result_json FROM detection_frames WHERE recording_id=? ORDER BY frame_index',
            (rec_id,)
        ).fetchall()
        db.close()
        return [{'frame_index': r['frame_index'], 'result_json': r['result_json']} for r in rows]
