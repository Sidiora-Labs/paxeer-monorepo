defmodule Indexer.Transform.PaxeerXPoolLogs do
  @moduledoc "Decodes EvoSwap manager events and price-feed aggregate rounds."
  import Bitwise
  alias Explorer.Chain.{Data, Hash}

  @precompile "0x0000000000000000000000000000000000001020"
  @definitions [
    {"Initialize",
     [
       {"id", "bytes32", true},
       {"currency0", "address", true},
       {"currency1", "address", true},
       {"fee", "uint24", false},
       {"tickSpacing", "int24", false},
       {"hooks", "address", false},
       {"sqrtPriceX96", "uint160", false},
       {"tick", "int24", false}
     ]},
    {"Swap",
     [
       {"id", "bytes32", true},
       {"sender", "address", true},
       {"amount0", "int128", false},
       {"amount1", "int128", false},
       {"sqrtPriceX96", "uint160", false},
       {"liquidity", "uint128", false},
       {"tick", "int24", false},
       {"fee", "uint24", false}
     ]},
    {"ModifyLiquidity",
     [
       {"id", "bytes32", true},
       {"sender", "address", true},
       {"tickLower", "int24", false},
       {"tickUpper", "int24", false},
       {"liquidityDelta", "int256", false},
       {"salt", "bytes32", false}
     ]},
    {"OraclePoolInitialized",
     [
       {"id", "bytes32", true},
       {"currency0", "address", true},
       {"currency1", "address", true},
       {"series", "uint24", false},
       {"baseIsCurrency0", "bool", false},
       {"baseMarket", "uint256", false},
       {"quoteMarket", "uint256", false},
       {"curve", "address", false}
     ]},
    {"OracleSwap",
     [
       {"id", "bytes32", true},
       {"sender", "address", true},
       {"amount0", "int128", false},
       {"amount1", "int128", false},
       {"feePips", "uint24", false},
       {"mode", "uint8", false},
       {"anchorWad", "uint256", false},
       {"roundTimestampMs", "uint64", false}
     ]},
    {"OracleLiquidity",
     [
       {"id", "bytes32", true},
       {"sender", "address", true},
       {"owner", "address", true},
       {"amount0", "int128", false},
       {"amount1", "int128", false},
       {"shares", "int256", false}
     ]},
    {"OracleModeChanged",
     [
       {"id", "bytes32", true},
       {"modeBefore", "uint8", false},
       {"modeAfter", "uint8", false},
       {"reason", "uint8", false}
     ]},
    {"PriceAggregated",
     [
       {"marketId", "uint256", true},
       {"indexPrice", "uint256", false},
       {"markPrice", "uint256", false},
       {"timestampMs", "uint64", false},
       {"sources", "uint32", false},
       {"dispersionBps", "uint32", false},
       {"roundSeq", "uint64", false}
     ]}
  ]

  def definitions, do: @definitions
  def precompile, do: @precompile
  def signature({name, fields}), do: name <> "(" <> Enum.map_join(fields, ",", &elem(&1, 1)) <> ")"
  def topic(definition), do: "0x" <> Base.encode16(ExKeccak.hash_256(signature(definition)), case: :lower)

  def parse(logs, manager) do
    Enum.reduce_while(logs, {:ok, %{pool_events: [], price_rounds: []}}, fn log, {:ok, rows} ->
      case decode(log, manager) do
        :ignore -> {:cont, {:ok, rows}}
        {:ok, table, row} -> {:cont, {:ok, Map.update!(rows, table, &[row | &1])}}
        {:error, _} = error -> {:halt, error}
      end
    end)
    |> case do
      {:ok, rows} -> {:ok, Map.new(rows, fn {key, values} -> {key, Enum.reverse(values)} end)}
      error -> error
    end
  end

  def decode(log, manager) do
    address = hex(Map.get(log, "address", Map.get(log, :address_hash)))

    topics =
      Map.get(log, "topics") ||
        Enum.reject(Enum.map([:first_topic, :second_topic, :third_topic, :fourth_topic], &Map.get(log, &1)), &is_nil/1)

    topics = Enum.map(topics, &hex/1)
    definition = Enum.find(@definitions, &(topic(&1) == List.first(topics)))

    cond do
      Map.get(log, "removed", false) -> {:error, :removed_log}
      is_nil(definition) -> :ignore
      elem(definition, 0) == "PriceAggregated" and address != @precompile -> :ignore
      elem(definition, 0) != "PriceAggregated" and address != hex(manager) -> :ignore
      true -> decode_event(log, address, topics, definition)
    end
  rescue
    _ in [ArgumentError, MatchError, FunctionClauseError] -> {:error, :malformed_log}
  end

  defp decode_event(log, address, [_topic | topics], {name, fields}) do
    data = hex(Map.get(log, "data", Map.get(log, :data)))
    "0x" <> encoded = data
    {:ok, binary} = Base.decode16(encoded, case: :mixed)
    words = for <<word::binary-size(32) <- binary>>, do: word
    true = byte_size(binary) == 32 * Enum.count(fields, &(not elem(&1, 2)))
    true = length(topics) == Enum.count(fields, &elem(&1, 2))

    {parameters, [], []} =
      Enum.reduce(fields, {%{}, topics, words}, fn {key, type, indexed}, {acc, ts, ds} ->
        if indexed do
          ["0x" <> value | rest] = ts
          {:ok, word} = Base.decode16(value, case: :mixed)
          {Map.put(acc, key, value(word, type)), rest, ds}
        else
          [word | rest] = ds
          {Map.put(acc, key, value(word, type)), ts, rest}
        end
      end)

    tx = hex(Map.get(log, "transactionHash", Map.get(log, :transaction_hash)))
    block_hash = hex(Map.get(log, "blockHash", Map.get(log, :block_hash)))
    {:ok, _} = Hash.Full.cast(tx)
    {:ok, _} = Hash.Full.cast(block_hash)

    row = %{
      transaction_hash: tx,
      block_hash: block_hash,
      block_number: quantity(Map.get(log, "blockNumber", Map.get(log, :block_number))),
      log_index: quantity(Map.get(log, "logIndex", Map.get(log, :index))),
      parameters: parameters
    }

    if name == "PriceAggregated" do
      {:ok, :price_rounds, Map.put(row, :market_id, Decimal.new(parameters["marketId"]))}
    else
      {:ok, :pool_events, Map.merge(row, %{pool_id: parameters["id"], manager: address, event_name: name})}
    end
  end

  defp value(<<value::unsigned-big-256>>, "bool") when value in [0, 1], do: value == 1
  defp value(<<0::96, address::binary-size(20)>>, "address"), do: hex_bytes(address)
  defp value(<<word::binary-size(32)>>, "bytes32"), do: hex_bytes(word)

  defp value(<<number::unsigned-big-256>>, "uint" <> bits) do
    true = number < 1 <<< String.to_integer(bits)
    Integer.to_string(number)
  end

  defp value(<<number::signed-big-256>>, "int" <> bits) do
    bound = 1 <<< (String.to_integer(bits) - 1)
    true = number >= -bound and number < bound
    Integer.to_string(number)
  end

  defp quantity("0x" <> number), do: String.to_integer(number, 16)
  defp quantity(number) when is_integer(number) and number >= 0, do: number
  defp hex(%Hash{} = hash), do: to_string(hash)
  defp hex(%Data{bytes: bytes}), do: hex_bytes(bytes)
  defp hex(value) when is_binary(value), do: String.downcase(value)
  defp hex(nil), do: nil
  defp hex_bytes(bytes), do: "0x" <> Base.encode16(bytes, case: :lower)
end
