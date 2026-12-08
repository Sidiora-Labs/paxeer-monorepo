import { useTranslation } from "@paxeer-network/i18n";
import {
  Button,
  ChainIcon,
  cn,
  Flex,
  modal,
  Tooltip,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  Spinner,
} from "@paxeer-network/ui";
import {
  ChainSelectorDialogId,
  ChainSelectorWidget,
} from "@paxeer-network/ui-chain-selector";
import { UseChainMenuScriptReturn } from "./chainMenu.script";

export const ChainMenu = (props: UseChainMenuScriptReturn) => {
  const { t } = useTranslation();

  if (props.wrongNetwork && props.isConnected && !props.disabledConnect) {
    return (
      <Tooltip
        open
        hideWhenDetached
        content={t("connector.wrongNetwork.tooltip")}
        className="oui-bg-base-5"
        arrow={{ className: "oui-fill-base-5" }}
      >
        <Button
          color="warning"
          size="md"
          onClick={() => {
            modal
              .show<{ wrongNetwork: boolean }>(ChainSelectorDialogId, {
                networkId: props.networkId,
                onChainChangeBefore: props.onChainChangeBefore,
                onChainChangeAfter: props.onChainChangeAfter,
              })
              .catch((error) => console.log(error));
          }}
        >
          {t("connector.wrongNetwork")}
        </Button>
      </Tooltip>
    );
  }

  if (!props.loading && !props.currentChainId) return null;

  const renderIcon = () => {
    if (props.loading) {
      return <Spinner className="oui-size-4" />;
    }

    if (props.currentChainId) {
      return <ChainIcon chainId={props.currentChainId} size="xs" />;
    }
  };

  const trigger = (
    <Flex
      intensity={600}
      justify="center"
      className={cn(
        "oui-relative oui-cursor-pointer",
        "oui-size-9 oui-items-center",
        "oui-rounded-full",
        "oui-transition-colors hover:oui-bg-base-5",
      )}
    >
      {renderIcon()}
      <svg
        width="10"
        height="10"
        viewBox="0 0 10 10"
        xmlns="http://www.w3.org/2000/svg"
        className="oui-absolute oui-end-0 oui-bottom-0"
      >
        <defs>
          <linearGradient
            id="paint0_linear_490_5080"
            x1="10"
            y1="5"
            x2="-5.79673e-08"
            y2="5"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="rgb(var(--oui-gradient-brand-end))" />
            <stop offset="1" stopColor="rgb(var(--oui-gradient-brand-start))" />
          </linearGradient>
        </defs>
        <path
          d="M10 7V0L0 10H7C8.65685 10 10 8.65685 10 7Z"
          fill="url(#paint0_linear_490_5080)"
        />
      </svg>
    </Flex>
  );

  return (
    <DropdownMenuRoot open={props.open} onOpenChange={props.onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          onCloseAutoFocus={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          sideOffset={4}
          collisionPadding={{ left: 16, right: 16 }}
          className={cn(
            "oui-bg-base-8 oui-w-screen oui-max-w-md oui-px-0 oui-py-2 oui-rounded",
            "oui-border oui-border-line",
            "oui-font-semibold",
          )}
        >
          <ChainSelectorWidget
            close={props.hide}
            onChainChangeBefore={props.onChainChangeBefore}
            onChainChangeAfter={props.onChainChangeAfter}
          />
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  );
};
