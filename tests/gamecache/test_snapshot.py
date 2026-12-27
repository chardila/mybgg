import gzip
import json
import sqlite3

from gamecache import github_integration
from gamecache.snapshot import same_collection

GAME = {
    'id': 1,
    'name': 'Azul',
    'rank': 100,
    'rating': 7.712,
    'usersrated': 1000,
    'numowned': 2000,
    'numplays': 4,
    'previous_players': json.dumps(['Ana', 'Beto']),
    'expansions': json.dumps([{'id': 2, 'name': 'B', 'players': []}, {'id': 3, 'name': 'C', 'players': []}]),
}


def snapshot(tmp_path, *games, mtime=0):
    path = tmp_path / 'db.sqlite'
    path.unlink(missing_ok=True)
    conn = sqlite3.connect(path)
    conn.execute(f'CREATE TABLE games ({", ".join(GAME)})')
    for game in games:
        conn.execute(f'INSERT INTO games VALUES ({", ".join("?" * len(GAME))})', [game[k] for k in GAME])
    conn.commit()
    conn.close()
    return gzip.compress(path.read_bytes(), mtime=mtime)


def test_same_data_with_a_different_gzip_timestamp_is_unchanged(tmp_path):
    assert same_collection(snapshot(tmp_path, GAME, mtime=1), snapshot(tmp_path, GAME, mtime=2))


def test_popularity_counters_and_tiny_rating_moves_are_ignored(tmp_path):
    newer = {**GAME, 'usersrated': 1001, 'numowned': 2007, 'rating': 7.714}
    assert same_collection(snapshot(tmp_path, GAME), snapshot(tmp_path, newer))


def test_list_and_row_order_are_ignored(tmp_path):
    other = {**GAME, 'id': 9, 'name': 'Bandido'}
    shuffled = {
        **GAME,
        'previous_players': json.dumps(['Beto', 'Ana']),
        'expansions': json.dumps(list(reversed(json.loads(GAME['expansions'])))),
    }
    assert same_collection(snapshot(tmp_path, GAME, other), snapshot(tmp_path, other, shuffled))


def test_visible_changes_are_detected(tmp_path):
    old = snapshot(tmp_path, GAME)
    for change in ({'numplays': 5}, {'rank': 99}, {'rating': 7.8}, {'previous_players': json.dumps(['Ana'])}):
        assert not same_collection(old, snapshot(tmp_path, {**GAME, **change})), change


def test_added_game_is_detected(tmp_path):
    assert not same_collection(snapshot(tmp_path, GAME), snapshot(tmp_path, GAME, {**GAME, 'id': 9}))


def test_unreadable_previous_snapshot_counts_as_changed(tmp_path):
    new = snapshot(tmp_path, GAME)
    assert not same_collection(None, new)
    assert not same_collection(b'not a gzip file', new)
    assert not same_collection(gzip.compress(b'not a database'), new)


def test_download_snapshot_fetches_the_matching_asset(monkeypatch):
    release = {'assets': [{'name': 'other', 'browser_download_url': 'no'},
                          {'name': 'db.gz', 'browser_download_url': 'https://example.test/db.gz'}]}
    monkeypatch.setattr(github_integration, '_make_http_request', lambda *a, **k: release)
    monkeypatch.setattr(github_integration, 'make_http_request', lambda url: url.encode())
    manager = github_integration.GitHubReleaseManager('o/r', 't')

    assert manager.download_snapshot('database', 'db.gz') == b'https://example.test/db.gz'
    assert manager.download_snapshot('database', 'missing.gz') is None


def test_download_snapshot_returns_none_when_github_fails(monkeypatch):
    def fail(*args, **kwargs):
        raise OSError('boom')

    monkeypatch.setattr(github_integration, '_make_http_request', fail)

    assert github_integration.GitHubReleaseManager('o/r', 't').download_snapshot('database', 'db.gz') is None
