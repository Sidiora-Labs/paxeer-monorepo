defmodule Explorer.Market.TokenFigures.Values do
  @moduledoc false

  def unix(%DateTime{} = time), do: DateTime.to_unix(time)

  def unix(str) when is_binary(str) do
    case DateTime.from_iso8601(str) do
      {:ok, dt, _} -> unix(dt)
      _ -> nil
    end
  end

  def unix(_), do: nil

  def integer(n) when is_integer(n), do: n

  def integer(n) when is_binary(n) and byte_size(n) <= 100 do
    case Integer.parse(n) do
      {i, ""} -> i
      _ -> nil
    end
  end

  def integer(_), do: nil

  def scaled(%Decimal{} = raw, places) when is_integer(places) and places in 0..255 do
    string(%{raw | exp: raw.exp - places})
  end

  def scaled(raw, places) when not is_struct(raw, Decimal) do
    if n = integer(raw), do: scaled(Decimal.new(n), places)
  end

  def scaled(_, _), do: nil

  def string(nil), do: nil

  def string(%Decimal{} = d) when is_integer(d.coef) and abs(d.exp) < 512 do
    d |> Decimal.normalize() |> Decimal.to_string(:normal)
  end

  def string(n) when is_float(n), do: string(Decimal.from_float(n))

  def string(n) when is_integer(n) or (is_binary(n) and byte_size(n) <= 100) do
    string(Decimal.new(n))
  rescue
    Decimal.Error -> nil
  end

  def string(_), do: nil

  def ratio(a, b) when not is_nil(a) and not is_nil(b) do
    if Decimal.gt?(b, 0), do: string(Decimal.div(a, b))
  end

  def ratio(_, _), do: nil

  def change(price, base) do
    if price && base && Decimal.gt?(base, 0) do
      price |> Decimal.sub(base) |> Decimal.mult(100) |> Decimal.div(base) |> Decimal.round(2) |> string()
    end
  end
end
