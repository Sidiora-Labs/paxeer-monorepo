defmodule Explorer.MicroserviceInterfaces.BENS do
  @moduledoc """
    Interface to interact with Blockscout ENS microservice
  """

  alias Explorer.{Chain, HttpClient}
  alias Explorer.Chain.{Address, Transaction}
  alias Explorer.Chain.Address.{DetailLookup, MetadataPreloader}
  alias Explorer.Utility.Microservice

  require Logger

  import Explorer.Chain.Address.MetadataPreloader, only: [maybe_preload_meta: 3]

  @post_timeout :timer.seconds(5)
  @request_error_msg "Error while sending request to BENS microservice"

  @name_ttl :timer.seconds(30)
  @service_retry_after :timer.seconds(30)
  @failure_threshold 3

  @doc "Begins resolving an address in parallel with its database reads."
  def start_address_lookup(hash) do
    if enabled?() do
      now = System.monotonic_time(:millisecond)
      deadline = now + Keyword.get(Application.fetch_env!(:explorer, __MODULE__), :detail_fetch_timeout, 300)

      {name_lookup(hash, now), deadline}
    end
  end

  defp name_lookup(hash, now) do
    case {ConCache.get(DetailLookup, :ens), ConCache.get(__MODULE__, hash)} do
      {{:cooldown, until}, _} when until > now ->
        nil

      {_, {_name, until}} when until > now ->
        nil

      _ ->
        DetailLookup.start({:ens, hash}, @post_timeout, fn -> resolve_name(hash) end,
          supervisor: Explorer.NameLookupSupervisor,
          on_finish: &record_outcome(hash, &1)
        )
    end
  end

  @doc "Uses the last successful answer if resolution is slow or unavailable."
  def finish_address_lookup(address, nil), do: address

  def finish_address_lookup(%Address{hash: hash} = address, {pid, deadline}) do
    DetailLookup.wait(pid, deadline)

    case ConCache.get(__MODULE__, hash) do
      {name, _until} -> %Address{address | ens_domain_name: name}
      nil -> address
    end
  end

  defp resolve_name(hash) do
    case batch_request([hash]) do
      {:ok, %{"names" => names}} when is_map(names) ->
        name = names[Address.checksum(hash)]
        ConCache.put(__MODULE__, hash, {name, System.monotonic_time(:millisecond) + @name_ttl})

      {:error, :disconnected} ->
        :disconnected

      _ ->
        :error
    end
  end

  # Serialize only the counter update. The network request never holds this lock.
  defp record_outcome(hash, outcome) do
    ConCache.isolated(DetailLookup, :ens, fn ->
      now = System.monotonic_time(:millisecond)

      case ConCache.get(DetailLookup, :ens) do
        {:cooldown, until} when until > now -> :ok
        {:failures, hashes, until} when until > now -> update_failures(outcome, [hash | hashes], now)
        _ -> update_failures(outcome, [hash], now)
      end
    end)
  end

  defp update_failures({:ok, :ok}, _, _), do: ConCache.dirty_delete(DetailLookup, :ens)

  defp update_failures(outcome, hashes, now) do
    distinct = Enum.uniq(hashes)
    until = now + @service_retry_after

    state =
      if outcome == {:ok, :disconnected} or length(distinct) >= @failure_threshold do
        {:cooldown, until}
      else
        {:failures, distinct, until}
      end

    ConCache.dirty_put(DetailLookup, :ens, %ConCache.Item{value: state, ttl: @service_retry_after})
  end

  @doc """
    Batch request for ENS names via POST.
    In multiprotocol mode: {{baseUrl}}/api/v1/addresses:batch-resolve with protocols in body.
    In legacy mode: {{baseUrl}}/api/v1/:chainId/addresses:batch-resolve-names
  """
  @spec ens_names_batch_request([binary()]) :: {:error, :disabled | binary() | Jason.DecodeError.t()} | {:ok, any}
  def ens_names_batch_request(addresses) do
    case batch_request(addresses) do
      {:error, :disconnected} -> {:error, @request_error_msg}
      result -> result
    end
  end

  defp batch_request(addresses) do
    with :ok <- Microservice.check_enabled(__MODULE__) do
      body =
        %{addresses: Enum.map(addresses, &to_string/1)}
        |> maybe_put_protocols_in_body()

      http_post_request(batch_resolve_name_url(), body)
    end
  end

  @doc """
    Request for address ENS name via GET.
    In multiprotocol mode: {{baseUrl}}/api/v1/addresses:lookup with protocols query parameter.
    In legacy mode: {{baseUrl}}/api/v1/:chainId/addresses:lookup
  """
  @spec address_lookup(binary()) :: {:error, :disabled | binary() | Jason.DecodeError.t()} | {:ok, any}
  def address_lookup(address) do
    with :ok <- Microservice.check_enabled(__MODULE__) do
      query_params =
        %{
          "address" => to_string(address),
          "resolved_to" => true,
          "owned_by" => false,
          "only_active" => true,
          "order" => "ASC"
        }
        |> maybe_put_protocols_param()

      http_get_request(address_lookup_url(), query_params)
    end
  end

  @doc """
    Request for address ENS name via GET.
    In multiprotocol mode: {{baseUrl}}/api/v1/addresses/{address_hash} with protocol_id query parameter (first protocol).
    In legacy mode: {{baseUrl}}/api/v1/:chainId/addresses/{address_hash}
  """
  @spec get_address(binary()) :: map() | nil
  def get_address(address) do
    result =
      with :ok <- Microservice.check_enabled(__MODULE__) do
        http_get_request(get_address_url(address), maybe_protocol_id_param())
      end

    parse_get_address_response(result)
  end

  @doc """
    Lookup for ENS domain name via GET.
    In multiprotocol mode: {{baseUrl}}/api/v1/domains:lookup with protocols query parameter.
    In legacy mode: {{baseUrl}}/api/v1/:chainId/domains:lookup
  """
  @spec ens_domain_lookup(binary()) :: {:error, :disabled | binary() | Jason.DecodeError.t()} | {:ok, any}
  def ens_domain_lookup(domain) do
    with :ok <- Microservice.check_enabled(__MODULE__) do
      query_params =
        %{
          "name" => domain,
          "only_active" => true,
          "sort" => "registration_date",
          "order" => "DESC"
        }
        |> maybe_put_protocols_param()

      http_get_request(domain_lookup_url(), query_params)
    end
  end

  @doc """
    Request for ENS name via GET.
    In multiprotocol mode: {{baseUrl}}/api/v1/domains:lookup
    In legacy mode: {{baseUrl}}/api/v1/:chainId/domains:lookup
  """
  @spec ens_domain_name_lookup(binary()) ::
          nil
          | %{address_hash: binary() | nil, expiry_date: any(), name: any(), names_count: integer(), protocol: any()}
  def ens_domain_name_lookup(domain) do
    domain |> ens_domain_lookup() |> parse_lookup_response()
  end

  defp http_post_request(url, body) do
    headers = [{"Content-Type", "application/json"}]

    case HttpClient.post(url, Jason.encode!(body), headers, recv_timeout: @post_timeout) do
      {:ok, %{body: body, status_code: 200}} ->
        Jason.decode(body)

      {_, error} ->
        old_truncate = Application.get_env(:logger, :truncate)
        Logger.configure(truncate: :infinity)

        Logger.error(fn ->
          [
            "Error while sending request to BENS microservice url: #{url}, body: #{inspect(body, limit: :infinity, printable_limit: :infinity)}: ",
            inspect(error, limit: :infinity, printable_limit: :infinity)
          ]
        end)

        Logger.configure(truncate: old_truncate)
        if disconnected?(error), do: {:error, :disconnected}, else: {:error, @request_error_msg}
    end
  end

  defp disconnected?(%{reason: reason}), do: disconnected?(reason)
  defp disconnected?({:failed_connect, _}), do: true
  defp disconnected?(reason), do: reason in [:econnrefused, :nxdomain, :enetunreach, :ehostunreach]

  defp http_get_request(url, query_params) do
    case HttpClient.get(url, [], params: query_params) do
      {:ok, %{body: body, status_code: 200}} ->
        Jason.decode(body)

      {_, error} ->
        old_truncate = Application.get_env(:logger, :truncate)
        Logger.configure(truncate: :infinity)

        Logger.error(fn ->
          [
            "Error while sending request to BENS microservice url: #{url}: ",
            inspect(error, limit: :infinity, printable_limit: :infinity)
          ]
        end)

        Logger.configure(truncate: old_truncate)
        {:error, @request_error_msg}
    end
  end

  @spec enabled?() :: boolean()
  def enabled?, do: Microservice.check_enabled(__MODULE__) == :ok

  defp batch_resolve_name_url do
    if multiprotocol?() do
      "#{addresses_url()}%3Abatch-resolve"
    else
      "#{addresses_url()}%3Abatch-resolve-names"
    end
  end

  defp address_lookup_url do
    "#{addresses_url()}:lookup"
  end

  defp get_address_url(address) do
    "#{addresses_url()}/#{address}"
  end

  defp domain_lookup_url do
    "#{domains_url()}%3Alookup"
  end

  defp addresses_url do
    "#{base_url()}/addresses"
  end

  defp domains_url do
    "#{base_url()}/domains"
  end

  defp base_url do
    if multiprotocol?() do
      "#{Microservice.base_url(__MODULE__)}/api/v1"
    else
      chain_id = Application.get_env(:block_scout_web, :chain_id)
      "#{Microservice.base_url(__MODULE__)}/api/v1/#{chain_id}"
    end
  end

  defp protocols do
    Application.get_env(:explorer, __MODULE__)[:protocols] || []
  end

  defp multiprotocol? do
    protocols() != []
  end

  defp main_protocol do
    List.first(protocols())
  end

  defp protocols_string do
    Enum.join(protocols(), ",")
  end

  defp maybe_put_protocols_param(query_params) do
    if multiprotocol?() do
      Map.put(query_params, "protocols", protocols_string())
    else
      query_params
    end
  end

  defp maybe_protocol_id_param do
    if multiprotocol?() do
      %{"protocol_id" => main_protocol()}
    end
  end

  defp maybe_put_protocols_in_body(body) do
    if multiprotocol?() do
      Map.put(body, :protocols, protocols_string())
    else
      body
    end
  end

  defp parse_lookup_response(
         {:ok,
          %{
            "items" =>
              [
                %{
                  "name" => name,
                  "expiry_date" => expiry_date,
                  "resolved_address" => resolved_address,
                  "protocol" => protocol
                }
                | _other
              ] = items
          }}
       ) do
    hash_or_nil = resolved_address["hash"] && Chain.string_to_address_hash_or_nil(resolved_address["hash"])
    address_hash = hash_or_nil && Address.checksum(hash_or_nil)

    %{
      name: name,
      expiry_date: expiry_date,
      names_count: Enum.count(items),
      address_hash: address_hash,
      protocol: protocol
    }
  end

  defp parse_lookup_response(_), do: nil

  defp parse_get_address_response(
         {:ok,
          %{
            "domain" => %{
              "name" => name,
              "expiry_date" => expiry_date,
              "resolved_address" => %{"hash" => address_hash_string}
            },
            "resolved_domains_count" => resolved_domains_count
          }}
       ) do
    {:ok, hash} = Chain.string_to_address_hash(address_hash_string)

    %{
      name: name,
      expiry_date: expiry_date,
      names_count: resolved_domains_count,
      address_hash: Address.checksum(hash)
    }
  end

  defp parse_get_address_response(_), do: nil

  @doc """
  Preloads ENS data to the list if BENS is enabled
  """
  @spec maybe_preload_ens(MetadataPreloader.supported_input()) :: MetadataPreloader.supported_input()
  def maybe_preload_ens(argument) do
    maybe_preload_meta(argument, __MODULE__, &MetadataPreloader.preload_ens_to_list/1)
  end

  @doc """
  Preloads ENS data to the list of the search results if BENS is enabled
  """
  @spec maybe_preload_ens_info_to_search_results(list()) :: list()
  def maybe_preload_ens_info_to_search_results(list) do
    maybe_preload_meta(list, __MODULE__, &MetadataPreloader.preload_ens_info_to_search_results/1)
  end

  @doc """
  Preloads ENS data to the transaction results if BENS is enabled
  """
  @spec maybe_preload_ens_to_transaction(Transaction.t()) :: Transaction.t()
  def maybe_preload_ens_to_transaction(transaction) do
    maybe_preload_meta(transaction, __MODULE__, &MetadataPreloader.preload_ens_to_transaction/1)
  end

  @doc """
  Preloads ENS data to the address results if BENS is enabled
  """
  @spec maybe_preload_ens_to_address(Address.t()) :: Address.t()
  def maybe_preload_ens_to_address(address) do
    maybe_preload_meta(address, __MODULE__, &MetadataPreloader.preload_ens_to_address/1)
  end
end
