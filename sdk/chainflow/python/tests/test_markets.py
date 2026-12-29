import json
from pathlib import Path

import pytest

from chainflow_data_gateway._models import construct_type, validate_type
from chainflow_data_gateway.types.market_list_response import MarketListResponse
from chainflow_data_gateway.types.market_retrieve_response import MarketRetrieveResponse

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures" / "markets"


@pytest.mark.parametrize("strict", [False, True])
def test_market_summaries_preserve_guarded_prices(strict: bool) -> None:
    # Both response paths used by BaseClient._process_response_data.
    decode = validate_type if strict else construct_type
    original = json.loads((FIXTURES / "legacy.json").read_bytes())
    legacy = decode(type_=MarketListResponse, value=original).markets
    assert len(legacy) == 18
    assert all(row.price is not None for row in legacy)
    unchanged = [row.to_json() for row in legacy[1:]]
    for name in ("unavailable", "held", "future", "missing"):
        data = json.loads((FIXTURES / f"{name}.json").read_bytes())
        result = decode(type_=MarketListResponse, value=data)
        assert len(result.markets) == 18
        assert [row.to_json() for row in result.markets[1:]] == unchanged
        row = result.markets[0]
        single = decode(type_=MarketRetrieveResponse, value={"ts": data["ts"], "market": data["markets"][0]})
        assert single.market == row
        assert result.markets[1].change_24h == 0
        if name == "unavailable":
            assert row.price_status == "unavailable"
            for key in ("price", "change_24h", "perp_mark_price", "perp_index_price", "perp_basis_bps"):
                assert key in row.model_fields_set
                assert getattr(row, key) is None
        elif name == "missing":
            assert row.price is None and "price" not in row.model_fields_set
        else:
            assert row.price == 77173
            assert row.price_status == ("held" if name == "held" else "under_review")
        encoded = json.loads(result.to_json())
        assert encoded == data
        assert decode(type_=MarketListResponse, value=encoded) == result
    assert all(row.price_status is None for row in legacy)


def test_single_ticker_exposes_503_after_default_retries() -> None:
    import httpx

    from chainflow_data_gateway import ChainflowDataGateway, InternalServerError

    attempts = 0

    def respond(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        return httpx.Response(503, headers={"retry-after-ms": "1"})

    with ChainflowDataGateway(
        rest_api_key="mock",
        http_client=httpx.Client(transport=httpx.MockTransport(respond)),
    ) as client:
        with pytest.raises(InternalServerError) as exc:
            client.markets.retrieve_ticker("BTC")
        assert exc.value.status_code == 503
        assert attempts == 3
