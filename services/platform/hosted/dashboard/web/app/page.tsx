import { headers } from "next/headers";
import { sessionCookiePresent } from "./session-server";
import DashboardClient from "./dashboard-client";
import { gatewayOriginConfigured, readGatewayTenant } from "./runtime-config";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const sessionPresent = sessionCookiePresent((await headers()).get("cookie"));
  return (
    <DashboardClient
      sessionPresent={sessionPresent}
      gatewayTenant={readGatewayTenant(process.env.DASHBOARD_GATEWAY_TENANT)}
      gatewayOriginConfigured={gatewayOriginConfigured(
        process.env.DASHBOARD_GATEWAY_ORIGIN,
      )}
    />
  );
}
