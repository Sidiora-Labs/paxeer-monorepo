defmodule BlockScoutWeb.Plug.CheckProxy do
  @moduledoc """
  Short-circuits optional integrations before any lookup or upstream request.
  """

  import Plug.Conn
  import Phoenix.Controller, only: [json: 2, action_name: 1]

  alias Explorer.ThirdPartyIntegrations.{NovesFi, SolidityScan, Xname}

  def init(opts), do: opts

  def call(conn, {provider, required}) do
    config = Application.get_env(:explorer, provider, [])

    if Enum.all?(required, fn key -> is_binary(config[key]) and String.trim(config[key]) != "" end) do
      conn
    else
      conn |> unavailable(provider, action_name(conn)) |> halt()
    end
  end

  defp unavailable(conn, NovesFi, :transaction), do: json(conn, nil)
  defp unavailable(conn, NovesFi, :describe_transactions), do: json(conn, [])

  defp unavailable(conn, NovesFi, :address_transactions) do
    json(conn, %{items: [], hasNextPage: false, pageNumber: 1, pageSize: 0, next_page_params: nil})
  end

  defp unavailable(conn, Xname, _), do: json(conn, %{data: %{level: nil}})

  # An absent report has no valid score or vulnerability counts.
  defp unavailable(conn, SolidityScan, _), do: conn |> put_status(:not_found) |> json(%{message: "Report unavailable"})
end
