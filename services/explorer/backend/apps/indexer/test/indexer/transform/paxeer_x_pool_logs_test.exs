defmodule Indexer.Transform.PaxeerXPoolLogsTest do
  use ExUnit.Case, async: true
  alias Indexer.Transform.PaxeerXPoolLogs, as: Logs
  @manager "0x0000000000000000000000000000000000001234"
  test "decodes all declared events, signed values and indexed fields" do
    for {name, fields} = definition <- Logs.definitions() do
      words =
        Enum.map(fields, fn {_key, type, _indexed} ->
          case type do
            "int" <> _ -> <<-7::signed-big-256>>
            "bool" -> <<1::256>>
            _ -> <<42::256>>
          end
        end)

      zipped = Enum.zip(fields, words)
      indexed = for {{_, _, true}, word} <- zipped, do: hex(word)
      data = for {{_, _, false}, word} <- zipped, into: <<>>, do: word

      log = %{
        "address" => if(name == "PriceAggregated", do: Logs.precompile(), else: @manager),
        "topics" => [Logs.topic(definition) | indexed],
        "data" => hex(data),
        "transactionHash" => hex(<<2::256>>),
        "blockHash" => hex(<<3::256>>),
        "blockNumber" => "0x5",
        "logIndex" => "0x2"
      }

      assert {:ok, table, row} = Logs.decode(log, @manager)
      assert table == if(name == "PriceAggregated", do: :price_rounds, else: :pool_events)
      assert row.log_index == 2

      for {key, type, _} <- fields do
        if String.starts_with?(type, "int"), do: assert(row.parameters[key] == "-7")
      end

      assert {:error, :malformed_log} = Logs.decode(Map.put(log, "data", "0x01"), @manager)
      assert :ignore = Logs.decode(Map.put(log, "address", "0x0000000000000000000000000000000000009999"), @manager)
      assert {:ok, rows} = Logs.parse([log], @manager)
      assert length(Map.fetch!(rows, table)) == 1
    end
  end

  test "uses the v4 Initialize signature" do
    definition = Enum.find(Logs.definitions(), &(elem(&1, 0) == "Initialize"))
    assert Logs.signature(definition) == "Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)"
    assert Logs.topic(definition) == "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438"
  end

  test "decodes the seven-field PriceAggregated event emitted by the price feed" do
    signature = "PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"
    definition = Enum.find(Logs.definitions(), &(elem(&1, 0) == "PriceAggregated"))
    assert Logs.signature(definition) == signature

    emitter = File.read!(Path.expand("../../../../../../../../modules/evm/keeper/pricefeed_logs.go", __DIR__))
    assert emitter =~ "crypto.Keccak256Hash([]byte(\"#{signature}\"))"

    price = Integer.pow(2, 255) + 1

    log = %{
      "address" => Logs.precompile(),
      "topics" => [hex(ExKeccak.hash_256(signature)), hex(<<18::256>>)],
      "data" => hex(<<price::256, 101::256, 12::256, 3::256, 70_000::256, 5::256>>),
      "transactionHash" => hex(<<2::256>>),
      "blockHash" => hex(<<3::256>>),
      "blockNumber" => "0x8",
      "logIndex" => "0x0"
    }

    assert {:ok, :price_rounds, row} = Logs.decode(log, @manager)
    assert Decimal.equal?(row.market_id, 18)

    assert row.parameters == %{
             "marketId" => "18",
             "indexPrice" => Integer.to_string(price),
             "markPrice" => "101",
             "timestampMs" => "12",
             "sources" => "3",
             "dispersionBps" => "70000",
             "roundSeq" => "5"
           }

    assert {:error, :malformed_log} = Logs.decode(Map.put(log, "data", hex(<<0::256>>)), @manager)

    overflow = hex(<<price::256, 101::256, 12::256, 3::256, 4_294_967_296::256, 5::256>>)
    assert {:error, :malformed_log} = Logs.decode(Map.put(log, "data", overflow), @manager)
  end

  defp hex(binary), do: "0x" <> Base.encode16(binary, case: :lower)
end
