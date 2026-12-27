defmodule Explorer.Chain.PaxeerX.MarketHistoryTest do
  use Explorer.DataCase, async: false

  alias Explorer.Chain.Block
  alias Explorer.Chain.PaxeerX.{PriceFeed, PriceObservation, PriceUpdate}
  alias Explorer.PagingOptions

  test "history matches the plain join across refusals and a cursor between submissions at one height" do
    for {height, observations} <- [
          {40, [true]},
          {41, [false, true]},
          {42, [true, false, true]},
          {43, [false]},
          {44, [true]},
          {45, [true]}
        ] do
      block = insert(:block, number: height, consensus: height != 45)

      submissions =
        observations
        |> Enum.with_index()
        |> Enum.map(fn {accepted, index} ->
          %{
            hash: transaction_hash(),
            index: index,
            feeder_hash: address_hash(),
            feeder_bech32: "sample",
            status: if(height == 44, do: 0, else: 1),
            gas_used: 1,
            gas_wanted: 1,
            observations: [
              %{
                market_id: 7,
                accepted: accepted,
                sequence: height * 10 + index,
                index_price: 100,
                mark_price: 101,
                source_timestamp_ms: 1000
              }
            ]
          }
        end)

      assert {:ok, _} = PriceFeed.replace_block_updates(block, submissions)
    end

    expected =
      Repo.all(
        from(o in PriceObservation,
          join: u in PriceUpdate,
          on: o.update_hash == u.hash,
          join: b in Block,
          on: b.hash == u.block_hash,
          where: o.market_id == 7 and o.accepted and u.status == 1 and b.consensus,
          order_by: [desc: o.block_number, desc: u.index],
          preload: [update: u]
        )
      )

    assert Enum.map(expected, &cursor/1) == [{42, 2}, {42, 0}, {41, 1}, {40, 0}]

    for size <- 1..3 do
      last =
        expected
        |> Enum.chunk_every(size)
        |> Enum.reduce(nil, fn page, key ->
          assert PriceFeed.market_updates(7, %PagingOptions{page_size: size, key: key}) == page
          cursor(List.last(page))
        end)

      assert PriceFeed.market_updates(7, %PagingOptions{page_size: size, key: last}) == []
    end
  end

  defp cursor(row), do: {row.block_number, row.update.index}
end
