import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  Checkbox,
  cn,
  Flex,
  Text,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuContent,
} from "@paxeer-network/ui";
import { InputStatus } from "../../types";
import type { AccountInfo } from "../withdrawForm/hooks/useWithdrawAccountId";

export type TextAreaInputProps = {
  value: string;
  onChange: (value: string) => void;
  status?: InputStatus;
  hintMessage?: string;
  placeholder?: string;
  className?: string;
  label: string;
  disabled?: boolean;
  enableAccountLookup?: boolean;
  accountInfo?: AccountInfo | null;
  accountDropdownOpen?: boolean;
  setAccountDropdownOpen?: (open: boolean) => void;
};

export const TextAreaInput = (props: TextAreaInputProps) => {
  const { t } = useTranslation();
  const {
    value,
    onChange,
    status,
    hintMessage,
    placeholder,
    label,
    enableAccountLookup,
    accountInfo,
    accountDropdownOpen,
    setAccountDropdownOpen,
  } = props;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [selectedAccount, setSelectedAccount] = useState<AccountInfo | null>(
    null,
  );

  const displayStatus: InputStatus | undefined = status;
  const displayHint = hintMessage;

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextValue = e.target.value;
    if (selectedAccount) {
      setSelectedAccount(null);
    }
    onChange?.(nextValue);

    // auto adjust height
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = "auto";
      textarea.style.height = `${textarea.scrollHeight}px`;
    }
  };

  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = "auto";
      textarea.style.height = `${textarea.scrollHeight}px`;
    }
  }, [value, selectedAccount?.address]);

  const prefix = (
    <div className="oui-absolute oui-start-3 oui-top-1 oui-z-10">
      <Text size="2xs" intensity={36}>
        {label}
      </Text>
    </div>
  );

  const message = (
    <Flex mb={1} gapX={1} px={1}>
      <Box
        width={4}
        height={4}
        r="full"
        className={cn(
          displayStatus === "error" && "oui-bg-danger-light",
          displayStatus === "warning" && "oui-bg-warning-light",
        )}
      ></Box>
      <Text
        size="xs"
        className={cn(
          displayStatus === "error" && "oui-text-danger-light",
          displayStatus === "warning" && "oui-text-warning-light",
        )}
      >
        {displayHint}
      </Text>
    </Flex>
  );

  const textareaNode = (
    <div className="oui-relative">
      {prefix}
      <div
        className={cn(
          "oui-relative oui-mb-1 oui-w-full oui-rounded",
          "oui-bg-base-6 oui-text-sm oui-text-base-contrast",
          "[[data-oui-theme=light]_&]:oui-bg-base-10",
          "oui-border oui-border-line-12",
          "oui-outline oui-outline-1 oui-outline-offset-0 oui-outline-transparent",
          "focus-within:oui-border-primary focus-within:oui-outline-primary",
          displayStatus === "error" &&
            "oui-border-danger focus-within:oui-border-danger focus-within:oui-outline-transparent",
          displayStatus === "warning" &&
            "oui-border-warning focus-within:oui-border-warning focus-within:oui-outline-transparent",
          "disabled:oui-cursor-not-allowed",
        )}
      >
        <textarea
          ref={textareaRef}
          placeholder={placeholder}
          className={cn(
            // hide resize height control and scrollbar
            "oui-resize-none oui-overflow-y-hidden",
            "oui-block oui-w-full oui-bg-transparent",
            "oui-px-3 oui-pt-5",
            selectedAccount?.address ? "oui-pb-0" : "oui-pb-2",
            "oui-text-base oui-text-base-contrast lg:oui-text-sm",
            "oui-rounded oui-outline-none",
            "placeholder:oui-text-base-contrast-36",
            props.className,
          )}
          rows={1}
          value={value}
          onChange={handleChange}
          onFocus={() => {
            if (accountInfo) {
              setAccountDropdownOpen?.(true);
            }
          }}
          disabled={props.disabled}
        />
        {selectedAccount?.address && (
          <div className="oui-flex oui-items-center oui-justify-between oui-px-3 oui-pb-2 oui-pt-1">
            <Text
              size="2xs"
              intensity={36}
              className="oui-truncate oui-leading-4"
            >
              ({t("common.address")}:{" "}
              <Text.formatted as="span" rule="address" range={[6, 4]}>
                {selectedAccount.address}
              </Text.formatted>
              )
            </Text>
          </div>
        )}
        {enableAccountLookup && (
          <DropdownMenuTrigger asChild>
            <span className="oui-absolute oui-start-0 oui-bottom-0 oui-w-0 oui-h-0" />
          </DropdownMenuTrigger>
        )}
      </div>
    </div>
  );

  if (!enableAccountLookup) {
    return (
      <div className="oui-relative">
        {textareaNode}
        {displayHint && message}
      </div>
    );
  }

  return (
    <DropdownMenuRoot
      open={!!(accountInfo && accountDropdownOpen)}
      onOpenChange={(open) => {
        if (!open) {
          setAccountDropdownOpen?.(false);
        }
      }}
    >
      {textareaNode}
      {displayHint && message}
      <DropdownMenuTrigger asChild>
        <span className="oui-invisible oui-w-0 oui-h-0 oui-overflow-hidden" />
      </DropdownMenuTrigger>
      {accountInfo && accountDropdownOpen && (
        <DropdownMenuPortal>
          <DropdownMenuContent
            align="start"
            className={cn(
              "oui-border oui-border-line oui-bg-base-8",
              "oui-rounded oui-shadow",
              "oui--mt-1 oui-p-1",
              "oui-w-[calc(var(--oui-spacing-md)-2.5rem)] oui-max-w-[calc(100vw-2rem)]",
            )}
            {...({
              onOpenAutoFocus: (event: any) => event.preventDefault(),
            } as any)}
          >
            <AccountResultItem
              item={accountInfo}
              disabled={props.disabled}
              selected={
                !!selectedAccount &&
                selectedAccount.accountId === accountInfo.accountId
              }
              onSelect={(account) => {
                onChange?.(account.accountId);
                setSelectedAccount(account);
                setAccountDropdownOpen?.(false);
              }}
            />
          </DropdownMenuContent>
        </DropdownMenuPortal>
      )}
    </DropdownMenuRoot>
  );
};

type AccountResultItemProps = {
  item: AccountInfo;
  disabled?: boolean;
  selected?: boolean;
  onSelect: (account: AccountInfo) => void;
};

const AccountResultItem = ({
  item,
  disabled,
  selected,
  onSelect,
}: AccountResultItemProps) => {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "oui-flex oui-w-full oui-items-center oui-justify-between",
        "oui-min-h-control-md oui-gap-2 oui-rounded-sm oui-px-2 oui-py-2",
        "oui-cursor-pointer hover:oui-bg-base-5",
        disabled && "oui-cursor-not-allowed oui-opacity-50",
      )}
      onClick={() => !disabled && onSelect(item)}
    >
      <div className="oui-flex oui-flex-col oui-items-start oui-gap-1">
        <Text
          size="sm"
          intensity={54}
          weight="semibold"
          className="oui-tracking-wide"
        >
          {t("common.accountId")}:{" "}
          <Text.formatted
            rule="address"
            range={[6, 4]}
            as="span"
            className="oui-text-primary-light"
          >
            {item.accountId}
          </Text.formatted>
        </Text>
        <Text size="2xs" intensity={36}>
          ({item.address})
        </Text>
      </div>
      <Checkbox checked={!!selected} />
    </div>
  );
};
