defmodule Explorer.Chain.Precompiles do
  @moduledoc """
  Address-scoped native ABIs. A current selector reserves its slot even if
  the payload is malformed. Events use the entire first topic.
  """

  alias ABI.FunctionSelector
  alias Explorer.Chain.SignatureDecoder

  @external_resource Path.join(__DIR__, "precompiles.json")
  contracts = @external_resource |> File.read!() |> Jason.decode!()

  @names Map.new(contracts, fn {"0x" <> hex, contract} ->
           {Base.decode16!(hex, case: :lower), Map.fetch!(contract, "name")}
         end)

  index = fn version ->
    for {"0x" <> hex, contract} <- contracts,
        item <- Map.fetch!(contract, version) do
      %FunctionSelector{} = selector = FunctionSelector.parse_specification_item(item)
      {{Base.decode16!(hex, case: :lower), selector.method_id}, selector}
    end
    |> Enum.group_by(&elem(&1, 0), &elem(&1, 1))
  end

  @selectors Map.merge(index.("historical"), index.("current"))

  def name(%{bytes: address}), do: Map.get(@names, address)
  def name(_), do: nil

  def call(%{bytes: address}, <<id::binary-size(4), _::binary>> = data) do
    match({address, id}, "function", &SignatureDecoder.call(&1, data))
  end

  def call(_, _), do: nil

  def event(%{address_hash: %{bytes: address}, first_topic: %{bytes: topic}} = log) do
    match({address, topic}, "event", &SignatureDecoder.event(&1, log))
  end

  def event(_), do: nil

  defp match(key, kind, decode) do
    case Map.get(@selectors, key) do
      nil -> nil
      [single] -> decode.(single)
      candidates -> SignatureDecoder.unique(candidates, kind, decode)
    end
  end
end
