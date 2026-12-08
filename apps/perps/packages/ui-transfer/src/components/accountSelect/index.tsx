import { useState } from "react";
import { SubAccount } from "@paxeer-network/hooks";
import {
  Box,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  Flex,
  ScrollArea,
  Text,
  cn,
} from "@paxeer-network/ui";
import { ExchangeIcon } from "../../icons";

type AccountSelectProps = {
  subAccounts?: SubAccount[];
  value?: SubAccount;
  onValueChange?: (subAccount: SubAccount) => void;
};

export const AccountSelect: React.FC<AccountSelectProps> = (props) => {
  const { subAccounts = [], value } = props;
  const [open, setOpen] = useState(false);

  const selectable = subAccounts.length > 1;

  const trigger = (
    <Flex
      className={cn(
        "oui-h-control-lg oui-rounded oui-border oui-border-line-12 oui-bg-base-6",
        "[&>svg]:oui-size-4 [&>svg]:oui-shrink-0",
        "[[data-oui-theme=light]_&]:oui-bg-base-10",
        selectable
          ? "oui-cursor-pointer hover:oui-border-line-16"
          : "oui-cursor-auto",
      )}
      px={3}
      gapX={2}
      justify="between"
      itemAlign="center"
    >
      <Flex direction="column" itemAlign="start">
        <Text.formatted
          size="xs"
          intensity={80}
          rule={value?.description ? undefined : "address"}
        >
          {value?.description || value?.id}
        </Text.formatted>
        <Text intensity={36} size="2xs">
          {`ID: `}
          <Text.formatted rule="address">{value?.id}</Text.formatted>
        </Text>
      </Flex>
      {selectable && <ExchangeIcon className="oui-text-base-contrast-54" />}
    </Flex>
  );

  const content = subAccounts.map((subAccount, index) => {
    const isActive = subAccount.id === value?.id;

    const asset = subAccount?.holding?.find(
      (item) => item.token === "USDC",
    )?.holding;

    return (
      <Flex
        key={subAccount.id}
        px={3}
        r="base"
        justify="between"
        itemAlign="center"
        className={cn(
          "oui-transfer-form-account-select-item",
          "oui-min-h-control-md oui-cursor-pointer oui-py-1 hover:oui-bg-base-5",
          isActive && "oui-bg-base-5",
          index !== 0 && "oui-mt-1",
        )}
        onClick={async () => {
          setOpen(false);
          props.onValueChange?.(subAccount);
        }}
      >
        <Flex gapX={1} itemAlign="center">
          <Flex direction="column" itemAlign="start" className="oui-text-2xs">
            <Text.formatted
              rule={subAccount?.description ? undefined : "address"}
              intensity={80}
            >
              {subAccount?.description || subAccount?.id}
            </Text.formatted>
            <Text intensity={36} size="2xs">
              {`ID: `}
              <Text.formatted rule="address">{subAccount?.id}</Text.formatted>
            </Text>
          </Flex>
        </Flex>
        <Flex gapX={3} itemAlign="center">
          <Text.numeral size="2xs" intensity={54} unit=" USDL">
            {asset || 0}
          </Text.numeral>
          {isActive && (
            <Box
              width={4}
              height={4}
              r="full"
              className="oui-transfer-form-account-select-active-dot oui-gradient-brand"
            />
          )}
        </Flex>
      </Flex>
    );
  });

  return (
    <DropdownMenuRoot open={selectable ? open : false} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          onCloseAutoFocus={(e) => e.preventDefault()}
          align="start"
          sideOffset={2}
          className={cn(
            "oui-transfer-form-account-select-dropdown-menu-content",
            "oui-font-semibold",
            "oui-border oui-border-line oui-bg-base-8 oui-p-1 oui-shadow",
            "oui-w-[var(--radix-dropdown-menu-trigger-width)]",
            "oui-select-none oui-rounded",
          )}
        >
          <ScrollArea>
            <div className="oui-max-h-64">{content} </div>
          </ScrollArea>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  );
};
