"""Export commit times from the local transactional outbox before teardown."""

import json, os, subprocess
from pathlib import Path

out = Path(os.environ["LPW_OUT"])
d = Path((out / "stack.log").read_text().splitlines()[0])
db = json.loads((d / "info").read_text())["DB"]["Name"]
sql = """select json_build_object('topic',p.topic,'sequence',b.sequence,
'commitMS',round(extract(epoch from pg_xact_commit_timestamp(b.xmin))*1000),
'frame',convert_from(b.frame,'UTF8')::json)
from api_stream.stream_delivery_outbox b join api_stream.stream_projection p using(partition_id)
where p.topic like 'market.trades.%' or p.topic like 'market.stats.%' or p.topic like 'market.candles.%.1m' or p.topic like 'market.rankings.%'
order by b.created_at"""
data = subprocess.check_output(
    [
        "psql",
        "-XAt",
        "-h",
        "127.0.0.1",
        "-p",
        "25433",
        "-U",
        "kindle_fixture",
        "-d",
        db,
        "-c",
        sql,
    ]
)
(out / "frames.ndjson").write_bytes(data)
