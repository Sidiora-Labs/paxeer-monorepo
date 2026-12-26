defmodule Explorer.SmartContract.SigProviderInterface do
  @moduledoc """
    Adapter for decoding events and function calls with https://github.com/blockscout/blockscout-rs/tree/main/sig-provider
  """

  alias Explorer.HttpClient
  alias Explorer.Utility.Microservice
  require Logger

  # The receive timeout also wraps the entire HTTP exchange, including connection setup.
  @request_options [timeout: 1_500, recv_timeout: 1_500]
  @max_entries 1_024

  @spec decode_function_call(map()) :: {:ok, list()} | {:error, term()}
  def decode_function_call(input) do
    get(transaction_input_decode_url(), %{"txInput" => to_string(input)})
  end

  @spec decode_event(list(), term()) :: {:ok, list()} | {:error, term()}
  def decode_event(topics, data) do
    get(decode_event_url(), %{
      "topics" => topics |> Enum.reject(&is_nil/1) |> Enum.join(","),
      "data" => to_string(data)
    })
  end

  defp get(url, params) do
    url = url <> "?" <> URI.encode_query(params)
    key = :crypto.hash(:sha256, url)

    case ConCache.get(__MODULE__, key) do
      nil ->
        with {:ok, _} = result <- request(fn -> HttpClient.get(url, [], @request_options) end) do
          remember(key, result)
        end

      cached ->
        cached
    end
  end

  @doc "Send distinct uncached events once and restore the original order, including duplicates."
  @spec decode_events_in_batch([map()]) :: {:ok, [map()]} | {:error, term()}
  def decode_events_in_batch(input) do
    url = decode_events_batch_url()
    events = Enum.uniq(input)
    cached = Map.new(events, &{&1, ConCache.get(__MODULE__, event_key(url, &1))})
    requests = Enum.filter(events, &is_nil(cached[&1]))

    with {:ok, results} <- post(url, requests) do
      # Keep the response independent of concurrent cache eviction or expiry.
      answers = Enum.into(Enum.zip(requests, results), cached)
      {:ok, Enum.map(input, &Map.fetch!(answers, &1))}
    end
  end

  defp event_key(url, event), do: :crypto.hash(:sha256, [url, event.topics, ":", event.data])

  defp post(_, []), do: {:ok, []}

  defp post(url, requests) do
    body = Jason.encode!(%{requests: requests})
    key = :crypto.hash(:sha256, [url, body])

    ConCache.get(__MODULE__, key) ||
      case request(fn -> HttpClient.post(url, body, [{"Content-Type", "application/json"}], @request_options) end) do
        {:ok, results} when length(results) == length(requests) ->
          Enum.each(Enum.zip(requests, results), fn
            {event, %{"abi" => abi}} when is_list(abi) -> remember(event_key(url, event), %{"abi" => abi})
            _ -> :ok
          end)

          {:ok, results}

        {:ok, _} ->
          # A partial response cannot be assigned to any individual event.
          remember(key, {:error, :invalid_batch})

        error ->
          error
      end
  end

  # Serialize only cache admission, never HTTP. Reserve one slot for the endpoint.
  defp remember(key, value) do
    ConCache.isolated(__MODULE__, :admission, fn ->
      if ConCache.size(__MODULE__) >= @max_entries - 1 do
        evict_one()
      end

      ConCache.dirty_put(__MODULE__, key, value)
    end)

    value
  end

  defp evict_one do
    # Only response keys are binary. Keep the cooldown independent of input churn.
    case :ets.select(ConCache.ets(__MODULE__), [{{:"$1", :_}, [{:is_binary, :"$1"}], [:"$1"]}], 1) do
      {[key], _} -> ConCache.dirty_delete(__MODULE__, key)
      _ -> :ok
    end
  end

  defp request(send_request) do
    endpoint = base_url()

    if ConCache.get(__MODULE__, :unavailable) == endpoint do
      {:error, :unavailable}
    else
      handle_response(send_request.(), endpoint)
    end
  end

  defp handle_response({:ok, %{status_code: 200, body: body}}, endpoint) do
    case Jason.decode(body) do
      {:ok, result} when is_list(result) -> {:ok, result}
      {:ok, _} -> {:error, :invalid_response}
      {:error, _} -> unavailable(endpoint, :invalid_json)
    end
  end

  defp handle_response({:ok, %{status_code: status}}, _) when status in [400, 404, 422], do: {:ok, []}

  defp handle_response({:ok, %{status_code: status}}, endpoint) when status == 429 or status in 500..599,
    do: unavailable(endpoint, status)

  defp handle_response({:error, %{reason: reason}}, endpoint), do: handle_response({:error, reason}, endpoint)

  defp handle_response({:error, reason}, endpoint) when reason in [:timeout, :connect_timeout, :econnrefused],
    do: unavailable(endpoint, reason)

  defp handle_response(_, _), do: {:error, :request_failed}

  defp unavailable(endpoint, reason) do
    ConCache.put(__MODULE__, :unavailable, endpoint)
    Logger.warning("Signature provider unavailable (#{reason})")
    {:error, :unavailable}
  end

  defp transaction_input_decode_url, do: "#{base_api_url()}" <> "/function"

  defp decode_event_url, do: "#{base_api_url()}" <> "/event"

  # cspell:disable
  defp decode_events_batch_url, do: "#{base_api_url()}" <> "/events%3Abatch-get"
  # cspell:enable

  def base_api_url, do: "#{base_url()}" <> "/api/v1/abi"

  def base_url do
    Microservice.base_url(__MODULE__)
  end

  def enabled?, do: Microservice.check_enabled(__MODULE__) == :ok
end
