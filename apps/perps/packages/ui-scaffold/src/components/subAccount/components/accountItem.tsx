import { useCallback } from "react";
import type { MouseEvent } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  cn,
  CopyIcon,
  Flex,
  formatAddress,
  Text,
  toast,
  Tooltip,
  useScreen,
} from "@paxeer-network/ui";
import { EditIcon } from "../icons";

interface AccountItemProps {
  isMainAccount?: boolean;
  accountId: string;
  description?: string;
  userAddress?: string;
  balance?: string;
  isCurrent?: boolean;
  onSwitch?: (accountId: string) => void;
  accountValue?: number;
  onEdit?: (accountItem: { accountId: string; description: string }) => void;
}

function splitAccountIdForDisplay(accountId: string) {
  return {
    leading: accountId.slice(0, 6),
    middle: accountId.slice(6, -4),
    trailing: accountId.slice(-4),
  };
}

interface AccountIdForCopyProps {
  accountId: string;
  onCopy: (event: MouseEvent) => void;
}

const AccountIdForCopy = (props: AccountIdForCopyProps) => {
  const info = splitAccountIdForDisplay(props.accountId);
  return (
    <Flex
      className="oui-min-h-control-lg oui-w-44"
      gap={2}
      justify="between"
      itemAlign="center"
    >
      <Text className="oui-w-full oui-break-all oui-text-2xs oui-text-base-contrast-36">
        <Text className="oui-text-base-contrast">{info.leading}</Text>
        <Text>{info.middle}</Text>
        <Text className="oui-text-base-contrast">{info.trailing}</Text>
      </Text>
      <CopyIcon
        onClick={props.onCopy}
        className="oui-cursor-pointer oui-text-base-contrast-36 hover:oui-text-base-contrast"
      />
    </Flex>
  );
};

export const AccountItem = (props: AccountItemProps) => {
  const { t } = useTranslation();
  const { isMobile } = useScreen();

  const {
    isMainAccount,
    accountId,
    description,
    userAddress,
    isCurrent,
    onSwitch,
    accountValue,
    onEdit,
  } = props;

  const copyAccountId = useCallback(
    (event: MouseEvent) => {
      event.stopPropagation();
      navigator.clipboard.writeText(accountId);
      toast.success(t("common.copy.copied"));
    },
    [accountId, t],
  );

  const handleSwitch = useCallback(() => {
    if (isCurrent) return;
    onSwitch?.(accountId);
  }, [isCurrent, onSwitch, accountId]);

  const handleEdit = useCallback(
    (event: MouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      onEdit?.({
        accountId,
        description: description ?? "",
      });
    },
    [onEdit, accountId, description],
  );

  const stopPropagation = useCallback((event: MouseEvent) => {
    event.stopPropagation();
  }, []);

  return (
    <Flex
      justify="between"
      itemAlign="center"
      width="100%"
      className={cn(
        "oui-relative oui-min-h-control-md oui-cursor-pointer oui-rounded oui-bg-base-6 oui-px-3 oui-py-1",
        "oui-border oui-border-line",
        isCurrent && "oui-border-primary",
        !isCurrent && "hover:oui-border-line-16 hover:oui-bg-base-5",
      )}
    >
      <div
        className="oui-absolute oui-inset-0 oui-z-0"
        onClick={handleSwitch}
      />
      {isCurrent && (
        <div
          className={cn(
            "oui-absolute -oui-end-px -oui-top-px",
            "oui-text-3xs oui-font-semibold oui-text-primary-contrast",
            "oui-rounded oui-rounded-ee-none oui-rounded-ss-none oui-bg-primary oui-px-1",
          )}
        >
          {t("subAccount.modal.current")}
        </div>
      )}
      <Flex direction="column" itemAlign="start" gap={0} className="oui-z-10">
        {isMainAccount ? (
          <Text className="oui-text-xs oui-font-semibold oui-text-base-contrast">
            {formatAddress(userAddress ?? "")}
          </Text>
        ) : (
          <Flex
            justify="start"
            itemAlign="center"
            className="oui-cursor-pointer oui-gap-1 oui-fill-base-contrast-54 hover:oui-fill-base-contrast"
            onClick={handleEdit}
          >
            <Text className="oui-text-xs oui-font-semibold oui-text-base-contrast">
              {description}
            </Text>
            <EditIcon className="oui-fill-base-contrast-54 hover:oui-fill-base-contrast" />
          </Flex>
        )}
        {isMobile ? (
          <Flex
            justify="start"
            itemAlign="center"
            gap={1}
            className="oui-w-full"
            onClick={stopPropagation}
          >
            <Text className="oui-text-2xs oui-text-base-contrast-36">
              ID: {formatAddress(accountId)}
            </Text>
            <CopyIcon
              size={12}
              onClick={copyAccountId}
              className="oui-shrink-0 oui-cursor-pointer oui-text-base-contrast-36 hover:oui-text-base-contrast"
            />
          </Flex>
        ) : (
          <Tooltip
            content={
              <AccountIdForCopy accountId={accountId} onCopy={copyAccountId} />
            }
          >
            <Text className="oui-text-2xs oui-text-base-contrast-36 hover:oui-text-base-contrast">
              ID: {formatAddress(accountId)}
            </Text>
          </Tooltip>
        )}
      </Flex>
      <Flex
        className="oui-text-xs oui-text-base-contrast"
        itemAlign="end"
        gap={1}
      >
        <Text.numeral rule="price" dp={2}>
          {accountValue ?? 0}
        </Text.numeral>
        <Text>USDL</Text>
      </Flex>
    </Flex>
  );
};
