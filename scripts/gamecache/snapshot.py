"""Decide whether a freshly built database differs from the published one.

The .gz bytes can't be compared: gzip stores a timestamp, lists can come out in
a different order on each run, and BGG's popularity counters move all the time.
"""

import gzip
import json
import logging
import os
import sqlite3
import tempfile

logger = logging.getLogger(__name__)

# Only used to order "Most Owned" / "Most Rated"; a change here alone isn't worth an upload.
IGNORED_COLUMNS = {'usersrated', 'numowned'}


def _canonical(value):
    if isinstance(value, dict):
        return {key: _canonical(item) for key, item in value.items()}
    if isinstance(value, list):
        return sorted((_canonical(item) for item in value), key=lambda item: json.dumps(item, sort_keys=True))
    return value


def _normalize(column, value):
    if column == 'rating' and value is not None:
        return round(value, 1)  # the site shows one decimal
    if isinstance(value, str) and value.startswith('['):
        try:
            return _canonical(json.loads(value))
        except ValueError:
            return value
    return value


def _read_games(gz_bytes):
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, 'snapshot.sqlite')
        with open(path, 'wb') as f:
            f.write(gzip.decompress(gz_bytes))
        conn = sqlite3.connect(path)
        try:
            cursor = conn.execute('SELECT * FROM games ORDER BY id')
            columns = [description[0] for description in cursor.description]
            return [
                {c: _normalize(c, v) for c, v in zip(columns, row) if c not in IGNORED_COLUMNS}
                for row in cursor
            ]
        finally:
            conn.close()


def same_collection(published_gz, new_gz):
    """True only when both snapshots are readable and hold the same visible data."""
    if not published_gz:
        return False
    try:
        return _read_games(published_gz) == _read_games(new_gz)
    except (OSError, EOFError, sqlite3.Error) as e:
        logger.warning(f"Could not compare with the published database: {e}")
        return False
