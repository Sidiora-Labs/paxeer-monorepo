defmodule BlockScoutWeb.API.V2.StoredTrace do
  @moduledoc "Formats indexed internal transactions as raw trace entries."

  alias Explorer.Chain.Wei

  def render(frames) do
    children =
      for %{trace_address: [_ | _] = path} <- frames, reduce: %{} do
        counts -> Map.update(counts, Enum.drop(path, -1), 1, &(&1 + 1))
      end

    Enum.map(frames, fn frame ->
      # Compacted records may no longer contain the original call path.
      entry = %{
        type: frame.type,
        transactionHash: frame.transaction_hash,
        traceAddress: frame.trace_address || [],
        subtraces: Map.get(children, frame.trace_address, 0),
        action: action(frame)
      }

      cond do
        frame.error -> Map.put(entry, :error, frame.error)
        result = result(frame) -> Map.put(entry, :result, result)
        true -> entry
      end
    end)
  end

  defp action(%{type: type} = frame) when type in [:create, :create2] do
    %{from: frame.from_address_hash, gas: quantity(frame.gas), init: frame.init || "0x", value: quantity(frame.value)}
  end

  defp action(%{type: :selfdestruct} = frame) do
    %{address: frame.from_address_hash, refundAddress: frame.to_address_hash, balance: quantity(frame.value)}
  end

  defp action(%{type: :reward} = frame) do
    %{author: frame.to_address_hash, rewardType: "block", value: quantity(frame.value)}
  end

  defp action(frame) do
    %{
      callType: frame.call_type_enum || frame.call_type || :call,
      from: frame.from_address_hash,
      to: frame.to_address_hash,
      gas: quantity(frame.gas),
      input: frame.input || "0x",
      value: quantity(frame.value)
    }
  end

  defp result(%{type: :call} = frame), do: %{gasUsed: quantity(frame.gas_used), output: frame.output || "0x"}

  defp result(%{type: type, created_contract_address_hash: address} = frame)
       when type in [:create, :create2] and not is_nil(address) do
    %{gasUsed: quantity(frame.gas_used), address: address, code: frame.created_contract_code || "0x"}
  end

  defp result(_), do: nil

  defp quantity(%Wei{value: value}), do: quantity(value)
  defp quantity(%Decimal{} = value), do: quantity(Decimal.to_integer(value))
  defp quantity(nil), do: "0x0"
  defp quantity(value), do: EthereumJSONRPC.integer_to_quantity(value)
end
