<!-- Source: https://docs.paxeer.app/kits/fastapi/ -->

# FastAPI

Protect Python routes and validate webhook configuration.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `layerx-fastapi`.

```
python3 -m venv .venv
. .venv/bin/activate
python -m pip install layerx-fastapi
```

## Quickstart

Use Python 3.11 or later on a Unix shell. Save the example as `check.py` and run `python check.py`.

```
from layerx_fastapi import DECLARED_KEYS
print(DECLARED_KEYS)
```

## Main calls

Use `read_declared_config` to parse environment settings and `assert_no_published_secrets` to reject exposed credentials.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/fastapi`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
