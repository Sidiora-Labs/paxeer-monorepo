defmodule Explorer.Repair.FeedRounds do
  import ExUnit.Assertions
  import Phoenix.ConnTest

  alias Explorer.Chain.PaxeerX.Pools
  alias Explorer.Factory

  @endpoint BlockScoutWeb.Endpoint

  def assert_market_rounds(block) do
    hash = to_string(Factory.transaction_hash())

    rounds =
      for index <- 0..1 do
        %{
          market_id: Decimal.new(18),
          log_index: index,
          transaction_hash: hash,
          parameters: %{"roundSeq" => to_string(index + 1)}
        }
      end

    assert {:ok, %{price_rounds: 2}} =
             Pools.replace_block(block, %{pool_events: [], price_rounds: rounds}, Factory.address_hash())

    path = "/api/v2/paxeer-x/feed/markets/18/rounds"

    assert %{
             "items" => [%{"market_id" => "18", "log_index" => 1, "parameters" => %{"roundSeq" => "2"}}],
             "next_page_params" => cursor
           } = request(path, %{"limit" => "1"})

    assert cursor == %{"block_number" => block.number, "log_index" => 1, "transaction_hash" => hash, "limit" => 1}

    assert %{
             "items" => [%{"market_id" => "18", "log_index" => 0, "parameters" => %{"roundSeq" => "1"}}],
             "next_page_params" => nil
           } = request(path, cursor)

    assert request("/api/v2/paxeer-x/feed/markets/19/rounds") == %{"items" => [], "next_page_params" => nil}
  end

  defp request(path, params \\ %{}), do: build_conn() |> get(path, params) |> json_response(200)
end
