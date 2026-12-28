defmodule BlockScoutWeb.API.V2.TokenPaginationTest do
  use BlockScoutWeb.ConnCase

  alias Explorer.Chain.{Address, Token}
  alias Explorer.PagingOptions

  setup do
    previous = :persistent_term.get(:market_token_fetcher_enabled, false)
    :persistent_term.put(:market_token_fetcher_enabled, true)
    on_exit(fn -> :persistent_term.put(:market_token_fetcher_enabled, previous) end)
  end

  for missing <- [
        [:circulating_market_cap],
        [:fiat_value],
        [:holder_count],
        [:name],
        [:circulating_market_cap, :fiat_value, :holder_count, :name]
      ] do
    test "continues after a token missing #{inspect(missing)} when the client drops nulls", %{conn: conn} do
      fields = [circulating_market_cap: 100, fiat_value: 2, holder_count: 3, name: "Token"]
      boundary = Keyword.merge(fields, Keyword.new(unquote(missing), &{&1, nil}))
      insert_list(49, :token, circulating_market_cap: 200)
      insert_list(2, :token, boundary)

      first = conn |> get("/api/v2/tokens") |> json_response(200)
      cursor = first["next_page_params"]
      params = Map.reject(cursor, fn {_, value} -> is_nil(value) end)
      second = conn |> get("/api/v2/tokens", params) |> json_response(200)

      assert length(first["items"]) == 50
      assert %{"items" => [_], "next_page_params" => nil} = second
      addresses = Enum.map(first["items"] ++ second["items"], & &1["address_hash"])
      expected = Token.list_top(nil, paging_options: %PagingOptions{page_size: 51})
      assert addresses == Enum.map(expected, &Address.checksum(&1.contract_address_hash))
      assert Enum.uniq(addresses) == addresses

      assert cursor["market_cap"] == to_string(boundary[:circulating_market_cap])
      assert cursor["fiat_value"] == to_string(boundary[:fiat_value])
      assert cursor["holders_count"] == (boundary[:holder_count] || "")
      assert cursor["name"] == to_string(boundary[:name])
      assert cursor["is_name_null"] == is_nil(boundary[:name])
    end
  end

  test "accepts an omitted price and distinguishes an empty name from a null name", %{conn: conn} do
    insert_list(49, :token, circulating_market_cap: 200)
    insert(:token, circulating_market_cap: 100, fiat_value: nil, holder_count: 0, name: "")
    last = insert(:token, circulating_market_cap: 100, fiat_value: nil, holder_count: 0, name: nil)

    first = conn |> get("/api/v2/tokens") |> json_response(200)
    cursor = first["next_page_params"]
    assert %{"name" => "", "is_name_null" => false} = cursor
    params = Map.delete(cursor, "fiat_value")

    query = params |> URI.encode_query() |> URI.decode_query()

    assert [paging_options: %{key: %{name: "", fiat_value: nil, holder_count: 0}}] =
             BlockScoutWeb.Chain.paging_options(query)

    assert %{"items" => [item], "next_page_params" => nil} =
             conn |> get("/api/v2/tokens", params) |> json_response(200)

    assert item["address_hash"] == Address.checksum(last.contract_address_hash)
  end
end
