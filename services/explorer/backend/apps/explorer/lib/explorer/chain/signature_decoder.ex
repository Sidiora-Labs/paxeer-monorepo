defmodule Explorer.Chain.SignatureDecoder do
  @moduledoc """
  Checks inferred ABIs against the original bytes. A successful ABI decode
  alone can leave trailing data or ignore non-canonical padding.
  """

  alias ABI.{Event, FunctionSelector, TypeEncoder}

  # Parameter names and provider-supplied values are not part of a signature.
  # Two distinct matching signatures or indexed layouts have no safe winner.
  def unique(candidates, kind, decode) do
    candidates
    |> Stream.map(fn candidate -> decode_candidate(candidate, kind, decode) end)
    |> Stream.reject(&is_nil/1)
    |> Stream.uniq_by(fn {selector, _} ->
      {selector.function, selector.types, selector.inputs_indexed}
    end)
    |> Enum.take(2)
    |> case do
      [match] -> match
      _ -> nil
    end
  end

  defp decode_candidate(%FunctionSelector{} = selector, _, decode), do: decode.(selector)

  defp decode_candidate(%{"name" => name, "inputs" => inputs} = candidate, kind, decode)
       when is_binary(name) and is_list(inputs) do
    with true <- Regex.match?(~r/\A[a-zA-Z_$][a-zA-Z0-9_$]*\z/, name),
         ^kind <- Map.get(candidate, "type", kind),
         abi = %{"name" => name, "inputs" => inputs, "type" => kind},
         %FunctionSelector{} = selector <- FunctionSelector.parse_specification_item(abi) do
      names =
        Enum.map(selector.input_names, fn name -> if is_binary(name), do: name, else: "" end)

      decode.(%{selector | input_names: names})
    else
      _ -> nil
    end
  rescue
    # One malformed answer must not discard a valid sibling.
    _ -> nil
  end

  defp decode_candidate(_, _, _), do: nil

  def call(selector, data) do
    with {%FunctionSelector{}, values} <- ABI.find_and_decode([selector], data),
         ^data <- ABI.encode(selector, values) do
      {selector, values}
    else
      _ -> nil
    end
  rescue
    _ -> nil
  end

  def event(selector, log) do
    topics = [log.second_topic, log.third_topic, log.fourth_topic] |> Enum.map(&(&1 && &1.bytes))
    [second, third, fourth] = topics
    data = log.data.bytes

    with {%FunctionSelector{}, mapping} <-
           Event.find_and_decode([selector], log.first_topic.bytes, second, third, fourth, data),
         args = Enum.zip(selector.types, mapping),
         true <- encoded_topics(args) == Enum.reject(topics, &is_nil/1),
         ^data <- encoded_data(args) do
      {selector, mapping}
    else
      _ -> nil
    end
  rescue
    _ -> nil
  end

  defp encoded_topics(args) do
    for {type, {_, _, true, value}} <- args do
      case value do
        # Indexed dynamic values are already opaque topic hashes.
        {:dynamic, hash} -> hash
        _ -> TypeEncoder.encode([value], [type])
      end
    end
  end

  defp encoded_data(args) do
    plain = for {type, {_, _, false, value}} <- args, do: {type, value}
    {types, values} = Enum.unzip(plain)
    TypeEncoder.encode(values, types)
  end
end
