import { FC, PropsWithChildren, ReactNode, useEffect, useRef } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Divider } from "../divider";
import { cue } from "../feel";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogContentProps,
} from "./dialog";
import {
  SimpleDialogFooter,
  SimpleDialogFooterProps,
} from "./simpleDialogFooter";

type SimpleDialogProps = {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  closable?: boolean;
  /**
   * Visible header title. When omitted, a screen-reader-only default is still
   * rendered so Radix `Dialog.Content` meets accessibility requirements.
   */
  title?: ReactNode | (() => ReactNode);
  description?: ReactNode;
  classNames?: {
    content?: string;
    body?: string;
    footer?: string;
    overlay?: string;
  };
  /** if provider, it will overrides others content props */
  contentProps?: DialogContentProps;
  // footer?: ReactNode;
} & SimpleDialogFooterProps;

/**
 * Simplified dialog component.
 */
const SimpleDialog: FC<PropsWithChildren<SimpleDialogProps>> = (props) => {
  const title = typeof props.title === "function" ? props.title() : props.title;

  // the dialog opens when its owner sets `open`, so the open cue is taken from
  // that rising edge (never from a first render that is already open)
  const wasOpen = useRef(props.open);
  useEffect(() => {
    if (props.open && !wasOpen.current) cue("sheet-open");
    wasOpen.current = props.open;
  }, [props.open]);

  const { onOpenChange } = props;

  return (
    <Dialog
      open={props.open}
      // the dialog's own close request (the X, the backdrop, Escape); a dialog
      // closed by its owner when a flow finishes never passes through here
      onOpenChange={
        onOpenChange &&
        ((next) => {
          onOpenChange(next);
          if (!next) cue("sheet-close");
        })
      }
    >
      <DialogContent
        size={props.size}
        closable={props.closable}
        onCloseAutoFocus={(event) => event.preventDefault()}
        /** prevent close dialog when click the mask  */
        // onPointerDownOutside={(event) => event.preventDefault()}
        className={props.classNames?.content}
        overlyClassName={props.classNames?.overlay}
        {...props.contentProps}
      >
        {title ? (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>
            <Divider intensity={8} />
          </>
        ) : (
          <DialogPrimitive.Title className="oui-sr-only">
            dialog title
          </DialogPrimitive.Title>
        )}
        <DialogBody className={props.classNames?.body}>
          {props.children}
        </DialogBody>
        {typeof props.description !== "undefined" && (
          <DialogDescription>{props.description}</DialogDescription>
        )}
        <SimpleDialogFooter
          actions={props.actions}
          className={props.classNames?.footer}
        />
      </DialogContent>
    </Dialog>
  );
};

export { SimpleDialog };

export type { SimpleDialogProps };
