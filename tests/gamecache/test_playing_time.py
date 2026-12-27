import pytest

from gamecache.models import BoardGame


@pytest.mark.parametrize("minutes,bucket", [
    (30, '< 30min'),
    (31, '30min - 1h'),
    (60, '30min - 1h'),
    (120, '1-2h'),
    (180, '2-3h'),
    (240, '3-4h'),
    (241, '> 4h'),
])
def test_playing_time_bucket_includes_its_upper_limit(minutes, bucket):
    assert BoardGame.calc_playing_time(None, {"playing_time": str(minutes)}) == bucket
