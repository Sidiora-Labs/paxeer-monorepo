import React, { FC, PropsWithChildren, ReactElement } from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { cnBase, VariantProps } from "tailwind-variants";
import { cue } from "../feel";
import { ScrollArea } from "../scrollarea";
import {
  SelectContent,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  selectVariants,
} from "./selectPrimitive";

export type SelectVariantProps = VariantProps<typeof selectVariants>;

export type SelectProps<T> = SelectPrimitive.SelectProps & {
  placeholder?: string;
  valueFormatter?: (
    value: T,
    options: {
      placeholder?: string;
    },
  ) => React.ReactNode;
  contentProps?: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>;
  showCaret?: boolean;
  maxHeight?: number;
  testid?: string;
  classNames?: {
    trigger?: string;
  };
} & SelectVariantProps;

export const Select = <T,>(props: PropsWithChildren<SelectProps<T>>) => {
  const {
    children,
    size,
    error,
    placeholder,
    variant,
    contentProps,
    valueFormatter: valueRenderer,
    showCaret,
    maxHeight,
    testid,
    classNames,
    onValueChange,
    ...rest
  } = props;

  return (
    <SelectRoot
      {...rest}
      // called only when a person picks a row with another value (re-picking the
      // current one, or a `value` set by code, never calls it); a held select
      // with no handler (nothing changes) stays silent
      onValueChange={(next) => {
        onValueChange?.(next);
        if (onValueChange || rest.value === undefined) cue("select");
      }}
    >
      <SelectTrigger
        size={size}
        error={error}
        variant={variant}
        showCaret={showCaret}
        className={cnBase(
          "oui-cursor-pointer focus:oui-ring-transparent",
          // !showCaret && "oui-cursor-auto",
          classNames?.trigger,
        )}
        data-testid={testid}
      >
        {typeof valueRenderer === "function" ? (
          valueRenderer((props.value || props.defaultValue) as T, {
            placeholder,
          })
        ) : (
          <SelectValue placeholder={placeholder} />
        )}
      </SelectTrigger>
      <SelectContent {...contentProps}>
        <ScrollArea>
          <div style={{ maxHeight }}>{children}</div>
        </ScrollArea>
      </SelectContent>
    </SelectRoot>
  );
};
