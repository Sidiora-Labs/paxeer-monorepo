defmodule BlockScoutWeb.API.V2.StoredTrace do
  @moduledoc "Formats indexed internal transactions as raw trace entries."

  alias Explorer.Chain.Wei

  @doc "Builds a call tree only when every stored path belongs to one complete tree."
  def call_tree(frames) do
    # In path order each parent precedes its contiguous, zero-based children.
    # Any duplicate, gap, missing path or orphan leaves unconsumed rows.
    case take_frame(Enum.sort_by(frames, & &1.trace_address), []) do
      {tree, []} when is_map(tree) -> {:ok, tree}
      _ -> :incomplete
    end
  end

  defp take_frame([%{trace_address: path, type: type, from_address_hash: from} = frame | rest], path)
       when not is_nil(from) and type in [:call, :create, :create2, :selfdestruct, :stop, :invalid] do
    {calls, remaining} = take_children(rest, path, 0, [])
    node = call_frame(frame)
    {if(calls == [], do: node, else: Map.put(node, :calls, calls)), remaining}
  end

  defp take_frame(frames, _path), do: {nil, frames}

  defp take_children(frames, path, index, acc) do
    case take_frame(frames, path ++ [index]) do
      {nil, rest} -> {Enum.reverse(acc), rest}
      {child, rest} -> take_children(rest, path, index + 1, [child | acc])
    end
  end

  defp call_frame(frame) do
    creation? = frame.type in [:create, :create2]
    type = if frame.type == :call, do: frame.call_type_enum || frame.call_type || :call, else: frame.type

    %{
      type: type |> Atom.to_string() |> String.upcase(),
      from: frame.from_address_hash,
      to: if(creation?, do: frame.created_contract_address_hash, else: frame.to_address_hash),
      gas: hex(frame.gas),
      gasUsed: hex(frame.gas_used),
      input: if(creation?, do: frame.init, else: frame.input) || "0x",
      output: if(creation?, do: frame.created_contract_code, else: frame.output),
      value: if(type != :staticcall, do: hex(frame.value)),
      error: frame.error
    }
    |> Map.reject(fn {_, value} -> is_nil(value) end)
  end

  defp hex(value), do: value |> quantity() |> String.downcase()

  @doc "The raw_trace socket event carries a flat list of entries."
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
