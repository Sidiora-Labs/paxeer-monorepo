import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { useEffect, useState } from "react";
import {
  useAccount,
  useConnect,
} from "@paxeer-network/paxeer-backend/walletRuntime";
import {
  usePaxeer,
  PAXEER_CONNECTOR_ID,
} from "@paxeer-network/paxeer-backend/core/wallet/embedded";
import {
  SimpleDialog,
  SimpleSheet,
  Button,
  Flex,
  Text,
  Input,
  toast,
  useScreen,
} from "@paxeer-network/ui";
import { ChainNamespace } from "@paxeer-network/types";
import { walletLabel } from "./walletLabel";
export function NativeWalletDialog() {
  const [request, setRequest] = useState<any>(null);
  const [email, setEmail] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const { connectors, connectAsync, isPending } = useConnect();
  const wallet = useAccount();
  const auth = usePaxeer();
  // Under 1024 the wallet connection opens as a bottom sheet; from 1024 it is
  // the centred dialog.
  const { isMobile } = useScreen();
  useEffect(() => {
    const listener = (event: Event) => {
      setEmailSent(false);
      setRequest((event as CustomEvent).detail);
    };
    window.addEventListener("paxeer-network:wallet-picker", listener);
    return () =>
      window.removeEventListener("paxeer-network:wallet-picker", listener);
  }, []);
  const connect = async (connector: (typeof connectors)[number]) => {
    try {
      const result = await connectAsync({ connector });
      const provider = await connector.getProvider();
      request?.resolve([
        {
          label: walletLabel(connector.name, provider),
          icon: "/pax-white.svg",
          provider,
          accounts: result.accounts.map((address) => ({ address })),
          chains: [{ id: result.chainId, namespace: ChainNamespace.evm }],
        },
      ]);
      setRequest(null);
    } catch (error) {
      toast.error(errorMessageForDisplay(error));
    }
  };
  useEffect(() => {
    if (!auth.isAuthenticated || !auth.publicWallet || wallet.isConnected)
      return;
    const connector = connectors.find(
      (item) => item.id === PAXEER_CONNECTOR_ID,
    );
    if (connector) void connect(connector);
  }, [auth.isAuthenticated, auth.publicWallet, wallet.isConnected]);
  const close = () => {
    request?.reject(new Error("Wallet connection cancelled."));
    setRequest(null);
  };
  const content = (
    <Flex direction="column" gap={2} itemAlign="stretch">
      {auth.wallet && !auth.isAuthenticated && (
        <>
          <Input
            type="email"
            value={email}
            onValueChange={setEmail}
            placeholder="Email address"
          />
          <Button
            loading={auth.authBusy}
            size={isMobile ? "xl" : undefined}
            disabled={!email.includes("@")}
            onClick={async () => {
              try {
                const result = await auth.signInWithEmail(email);
                if (result.ok) setEmailSent(true);
                else toast.error(result.error ?? "Unable to sign in.");
              } catch (error) {
                toast.error(errorMessageForDisplay(error));
              }
            }}
          >
            Continue with email
          </Button>
          {emailSent && (
            <Text size="xs">Check your email for the sign-in link.</Text>
          )}
          <Flex gap={2}>
            <Button
              fullWidth
              variant="outlined"
              loading={auth.authBusy}
              onClick={() =>
                void auth
                  .signInWithOAuth("google")
                  .catch((error) => toast.error(errorMessageForDisplay(error)))
              }
            >
              Google
            </Button>
            <Button
              fullWidth
              variant="outlined"
              loading={auth.authBusy}
              onClick={() =>
                void auth
                  .signInWithOAuth("github")
                  .catch((error) => toast.error(errorMessageForDisplay(error)))
              }
            >
              GitHub
            </Button>
          </Flex>
        </>
      )}
      {connectors
        .filter((connector) => connector.id !== PAXEER_CONNECTOR_ID)
        .map((connector) => (
          <Button
            key={connector.uid}
            fullWidth
            loading={isPending}
            variant="contained"
            color="secondary"
            size="xl"
            className={isMobile ? "oui-h-row-setting" : undefined}
            onClick={() => void connect(connector)}
          >
            {walletLabel(connector.name)}
          </Button>
        ))}
      {auth.isAuthenticated && (
        <Button
          loading={isPending}
          size="xl"
          className={isMobile ? "oui-h-row-setting" : undefined}
          onClick={() => {
            const connector = connectors.find(
              (item) => item.id === PAXEER_CONNECTOR_ID,
            );
            if (connector) void connect(connector);
          }}
        >
          Paxeer wallet
        </Button>
      )}
      <Text size="xs" intensity={54}>
        Connect your wallet to trade on Paxeer Xtrades.
      </Text>
    </Flex>
  );
  // Closing either container in any way (scrim, close control, Escape)
  // cancels the pending request through the same `close`.
  if (isMobile)
    return (
      <SimpleSheet
        open={Boolean(request)}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="Connect wallet"
      >
        {content}
      </SimpleSheet>
    );
  return (
    <SimpleDialog
      open={Boolean(request)}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title="Connect wallet"
      size="md"
    >
      {content}
    </SimpleDialog>
  );
}
