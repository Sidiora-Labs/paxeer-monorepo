defmodule Explorer.SmartContract.RustVerifierInterface do
  @moduledoc """
    Adapter for contracts verification with https://github.com/blockscout/blockscout-rs/blob/main/smart-contract-verifier
  """
  use Explorer.SmartContract.RustVerifierInterfaceBehaviour

  def health do
    url = base_url()
    config = Application.get_env(:explorer, Explorer.SmartContract.RustVerifierInterfaceBehaviour, [])

    provider =
      cond do
        enabled?() != true or is_nil(url) -> "disabled"
        url == "https://eth-bytecode-db.services.blockscout.com" -> "default_bytecode_db"
        config[:eth_bytecode_db?] -> "configured_bytecode_db"
        true -> "configured_verifier"
      end

    status = if provider == "disabled", do: "disabled", else: cached_probe(url)
    %{provider: provider, status: status}
  end

  defp cached_probe(url) do
    ConCache.get_or_store(__MODULE__, url, fn -> probe(url) end)
  end

  defp probe(url) do
    case HttpClient.get(url <> "/health", put_api_key_header([]), timeout: 2_000, recv_timeout: 12_000) do
      {:ok, %{status_code: 200, body: body}} ->
        case Jason.decode(body) do
          {:ok, %{"status" => "SERVING"}} -> "healthy"
          _ -> "unhealthy"
        end

      _ ->
        "unreachable"
    end
  end
end
