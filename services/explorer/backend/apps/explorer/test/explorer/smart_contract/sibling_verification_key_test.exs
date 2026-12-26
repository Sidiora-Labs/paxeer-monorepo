defmodule Explorer.SmartContract.SiblingVerification.KeyTest do
  use ExUnit.Case, async: true

  alias Explorer.SmartContract.SiblingVerification.Key

  test "uses the CBOR trailer and runtime length" do
    # 0xa1 0x64 "solc" 0x63 "abc" is a valid metadata map.
    trailer = <<0xA1, 0x64, "solc", 0x63, "abc">>
    first = :binary.copy(<<0x60>>, 256) <> trailer <> <<byte_size(trailer)::16>>
    second = :binary.copy(<<0x61>>, 256) <> trailer <> <<byte_size(trailer)::16>>

    assert %{metadata_key: key, code_length: length} = Key.for_code(first)
    assert %{metadata_key: ^key, code_length: ^length} = Key.for_code(second)
    refute Key.for_code(<<0>>)
  end

  test "falls back to the full runtime digest for missing or invalid metadata" do
    for code <- [:binary.copy(<<0>>, 32), :binary.copy(<<1>>, 32) <> <<0xFF, 0, 1>>] do
      assert Key.for_code(code) == %{metadata_key: :crypto.hash(:md5, code), code_length: byte_size(code)}
    end
  end

  test "excludes standard and compact minimal proxies" do
    implementation = :crypto.strong_rand_bytes(20)
    proxy = <<0x363D3D373D3D3D363D73::10-unit(8), implementation::binary, 0x5AF43D82803E903D91602B57FD5BF3::15-unit(8)>>
    refute Key.for_code(proxy)
    refute Key.for_code(<<0x363D3D373D3D3D363D72::80, 1::152, 0x5AF43D82803E903D91602A57FD5BF3::120>>)
    refute Key.for_code(<<0x3D3D3D3D363D3D37363D73::88, 1::160, 0x5AF43D3D93803E602A57FD5BF3::104>>)
  end
end
