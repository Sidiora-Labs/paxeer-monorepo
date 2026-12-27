defmodule BlockScoutWeb.Specs do
  @moduledoc """
  Provides utility functions for working with Phoenix router routes in API specification modules.

  This module contains shared functionality used by `BlockScoutWeb.Specs.Public` and
  `BlockScoutWeb.Specs.Private` for route manipulation and processing.
  """

  require Logger

  alias OpenApiSpex.{Operation, Plug.Cache}

  @doc "Prepare the API description and its operation lookup before the endpoint starts."
  @spec prepare(module()) :: :ok
  def prepare(module) do
    {groups, declarations} =
      Enum.map_reduce(module.route_groups(), %{}, fn routes, acc ->
        Enum.map_reduce(routes, acc, &prepare_route/2)
      end)

    spec = module.spec(groups)

    # Use the resolved operations for both kinds of key, including duplicate operation IDs.
    by_id =
      for {_, item} <- spec.paths, %Operation{} = op <- Map.values(item), into: %{}, do: {op.operationId, op}

    lookup = Enum.reduce(declarations, by_id, &put_action/2)
    Cache.adapter().put(module, {spec, lookup})
  catch
    kind, reason ->
      Logger.warning("Cannot prepare #{inspect(module)}: #{failure_kind(kind, reason)}")
  end

  defp failure_kind(:error, reason) when is_exception(reason), do: "error #{inspect(reason.__struct__)}"
  defp failure_kind(kind, _reason), do: Atom.to_string(kind)

  defp prepare_route(%{plug: controller, plug_opts: action} = route, declarations) do
    if Code.ensure_loaded?(controller) and function_exported?(controller, :open_api_operation, 1) do
      key = {controller, action}
      op = Map.get_lazy(declarations, key, fn -> operation(controller, action) end)
      {%{route | plug: __MODULE__, plug_opts: op}, Map.put(declarations, key, op)}
    else
      {route, declarations}
    end
  end

  # Paths.from_routes/1 calls the route's plug. Supply the declaration already read
  # so a controller exception stays local to its action.
  @doc false
  def open_api_operation(operation), do: operation

  defp operation(controller, action) do
    controller.open_api_operation(action) || nil
  catch
    kind, reason ->
      Logger.warning("Cannot prepare #{inspect(controller)}.#{action}: #{failure_kind(kind, reason)}")
      nil
  end

  defp put_action({{controller, action} = key, %Operation{} = op}, lookup) do
    case Map.fetch(lookup, op.operationId) do
      {:ok, resolved} ->
        Map.put(lookup, key, resolved)

      :error ->
        Logger.warning("Cannot prepare #{inspect(controller)}.#{action}: missing operation #{inspect(op.operationId)}")
        lookup
    end
  end

  defp put_action(_, lookup), do: lookup

  @doc """
  Retrieves all routes from the given router module and prepends a prefix to each route's path.

  ## Parameters
  - `router`: A Phoenix router module that implements `__routes__/0`.
  - `prefix`: A string to prepend to each route's path.

  ## Returns
  - A list of route maps with the `:path` values modified to include the prefix.
  """
  @spec routes_with_prefix(module(), String.t()) :: [map()]
  def routes_with_prefix(router, prefix) do
    router.__routes__()
    |> Enum.map(fn %{path: path} = route -> %{route | path: prefix <> path} end)
  end
end
