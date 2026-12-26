defmodule Explorer.SmartContract.SiblingVerification.Key do
  @moduledoc """
  Runtime buckets used by both the initial backfill and the indexer.
  A bucket is only a search hint. Verification always uses the original bytes.
  """

  use Ecto.Schema

  @primary_key {:address_hash, Explorer.Chain.Hash.Address, autogenerate: false}
  schema "contract_siblings" do
    field(:metadata_key, :binary)
    field(:code_length, :integer)
    field(:source_id, :binary)
  end

  def for_code(code) when is_binary(code) and byte_size(code) >= 32 do
    unless proxy?(code) do
      %{metadata_key: trailer_key(code) || :crypto.hash(:md5, code), code_length: byte_size(code)}
    end
  end

  def for_code(_), do: nil

  defp trailer_key(code) do
    size = byte_size(code) - 2
    <<_::binary-size(size), length::16>> = code

    with true <- length > 0 and length <= size,
         trailer = binary_part(code, size - length, length),
         {:ok, metadata, ""} when is_map(metadata) <- CBOR.decode(trailer),
         true <- Enum.any?(~w(ipfs bzzr0 bzzr1 solc vyper), &Map.has_key?(metadata, &1)) do
      :crypto.hash(:sha256, trailer)
    else
      _ -> nil
    end
  rescue
    # Arbitrary bytecode can end with a plausible length and invalid CBOR.
    _ -> nil
  end

  # Standard and compact clones, including vanity addresses using PUSH1..PUSH19.
  defp proxy?(<<0x363D3D373D3D3D363D::72, push, rest::binary>>) when push in 0x60..0x73 do
    n = push - 0x5F
    match?(<<_::binary-size(n), 0x5AF43D82803E903D9160::80, _, 0x57FD5BF3::32>>, rest)
  end

  defp proxy?(<<0x3D3D3D3D363D3D37363D::80, push, rest::binary>>) when push in 0x60..0x73 do
    n = push - 0x5F
    match?(<<_::binary-size(n), 0x5AF43D3D93803E60::64, _, 0x57FD5BF3::32>>, rest)
  end

  defp proxy?(<<0x365F5F375F5F365F73::72, _::160, 0x5AF43D5F5F3E6029573D5FFD5B3D5FF3::128>>), do: true
  defp proxy?(_), do: false
end
