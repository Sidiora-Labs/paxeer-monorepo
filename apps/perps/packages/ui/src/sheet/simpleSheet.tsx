import { FC, PropsWithChildren, ReactNode, useEffect, useRef } from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { Sheet, SheetContent, SheetHeader } from ".";
import { Divider } from "../divider";
import { cue } from "../feel";
import { SheetBody, SheetContentProps, SheetTitle } from "./sheet";

export interface SimpleSheetProps {
  /**
   * Visible header title. When omitted, a screen-reader-only default is still
   * rendered so Radix `Dialog.Content` meets accessibility requirements.
   */
  title?: ReactNode | (() => ReactNode);
  leading?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  classNames?: {
    content?: string;
    body?: string;
    header?: string;
    overlay?: string;
  };
  contentProps?: SheetContentProps;
  closable?: boolean;
}

export const SimpleSheet: FC<PropsWithChildren<SimpleSheetProps>> = (props) => {
  const {
    open,
    onOpenChange,
    classNames,
    contentProps,
    closable = true,
  } = props;

  const title = typeof props.title === "function" ? props.title() : props.title;

  // the sheet opens when its owner sets `open`, so the open cue is taken from
  // that rising edge (never from a first render that is already open)
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) cue("sheet-open");
    wasOpen.current = open;
  }, [open]);

  return (
    <Sheet
      open={open}
      // the sheet's own close request (the X, the backdrop, Escape); a sheet
      // closed by its owner when a flow finishes never passes through here
      onOpenChange={
        onOpenChange &&
        ((next) => {
          onOpenChange(next);
          if (!next) cue("sheet-close");
        })
      }
    >
      <SheetContent
        className={classNames?.content}
        overlayClassName={classNames?.overlay}
        closeable={closable}
        {...contentProps}
      >
        {title ? (
          <>
            <SheetHeader leading={props.leading}>
              <SheetTitle>{title}</SheetTitle>
            </SheetHeader>
            <Divider />
          </>
        ) : (
          <SheetPrimitive.Title className="oui-sr-only">
            sheet title
          </SheetPrimitive.Title>
        )}
        <SheetBody className={classNames?.body}>{props.children}</SheetBody>
      </SheetContent>
    </Sheet>
  );
};
