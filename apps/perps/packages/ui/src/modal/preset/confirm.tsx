import { create } from "../modalHelper";
import { useModal } from "../useModal";
import {  SimpleDialog, SimpleDialogProps } from "../../dialog";
import { modalActions } from "../modalContext";
import { Text } from "../../typography";
import { useScreen } from "../../hooks";
import { useLocale } from "../../locale";

export type ConfirmProps = {
  content?: React.ReactNode;
  footer?: React.ReactNode;
  onOk?: () => Promise<any>;
  okLabel?: string;
  onCancel?: () => Promise<any>;
  cancelLabel?: string;
  contentClassName?: string;
  bodyClassName?: string;
  // closeableSize?: number;
  // okId?: string;
  // cancelId?: string;
} & Pick<SimpleDialogProps, "title" | "classNames" | "size">;

export const ConfirmDialog = create<ConfirmProps>((props) => {
  const { size } = props;
  const { visible, hide, resolve, reject, onOpenChange } = useModal();
  const [locale] = useLocale("modal");

  const { isMobile } = useScreen();

  const defaultSize = isMobile ? "xs" : "sm";
  
  const title = typeof props.title === "function" ? props.title() : props.title;

  return (
    <SimpleDialog
      open={visible}
      title={
        <Text size="xl" weight="semibold">
          {title}
        </Text>
      }
      size={size || defaultSize}
      classNames={{
        // Centred card: radius 12, base-8 fill, 1px line border, shadow-2.
        // Default width 420 at desktop; 358 (viewport minus 16 each side) on phones.
        content: [
          "!oui-rounded-lg oui-bg-base-8 oui-border oui-border-line oui-shadow-lg",
          // Title 20/600, centred.
          "[&_.oui-dialog-title]:oui-justify-center [&_.oui-dialog-title]:oui-text-center",
          props.size ? "" : "xl:!oui-max-w-md",
          "max-xl:!oui-w-[calc(100%-2rem)] max-xl:!oui-max-w-none",
          props.contentClassName ?? "",
        ].join(" "),
        body: [
          "oui-text-sm oui-text-base-contrast-54",
          props.bodyClassName ?? "",
        ].join(" "),
        // Phones: buttons stacked, primary on top, 8 apart.
        footer:
          "max-xl:oui-flex-col-reverse max-xl:oui-items-stretch oui-gap-2",
        ...props.classNames,
      }}
      // maxWidth={props.maxWidth}
      closable
      // closeableSize={props.closeableSize}
      // okId={props.okId}
      // cancelId={props.cancelId}
      onOpenChange={(open) => {
        if (!open) {
          reject();
        }
        onOpenChange(open);
      }}
      actions={{
        primary: {
          label: props.okLabel ?? locale.confirm,
          className:
            "oui-w-full oui-font-semibold oui-text-sm !oui-h-control-md max-xl:!oui-h-control-xl max-xl:oui-text-base",
          "data-testid": "oui-testid-confirm-dialog-confirm-btn",
          onClick: () => {
            return Promise.resolve()
              .then(() => {
                if (typeof props.onOk === "function") {
                  return props.onOk();
                }
                return true;
              })
              .then(
                (data?: any) => {
                  resolve(data);
                  hide();
                },
                (err) => {
                  reject(err);
                  hide();
                }
              );
          },
        },
        secondary: {
          label: props.cancelLabel ?? locale.cancel,
          className:
            "oui-w-full oui-font-semibold oui-text-sm !oui-h-control-md max-xl:!oui-h-control-xl max-xl:oui-text-base",
          "data-testid": "oui-testid-confirm-dialog-cancel-btn",
          onClick: () => {
            return Promise.resolve()
              .then(() => {
                if (typeof props.onCancel === "function") {
                  return props.onCancel();
                }
                return Promise.reject('cancel');
              })
              .then(
                (data?: any) => {
                  resolve(data);
                  hide();
                },
                (err) => {
                  reject(err);
                  hide();
                }
              );
          },
        },
      }}
    >
      <div className="oui-text-sm">{props.content}</div>
    </SimpleDialog>
  );
});

export const confirm = <T = any, >(props: ConfirmProps):Promise<T> => {
  return modalActions.show(ConfirmDialog, props);
};
