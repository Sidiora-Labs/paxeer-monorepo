"use client";

import { FC } from "react";
import {
  ToastBar,
  toast,
  Toaster as PrimitiveToaster,
  ToastOptions,
} from "react-hot-toast";
import { CloseIcon, cn } from "..";
import {
  ToastErrorIcon,
  ToastLoadingIcon,
  ToastSuccessIcon,
} from "../icon/toasterIcons";

interface ToastProps extends ToastOptions {}

export const Toaster: FC<ToastProps> = (props) => {
  return (
    // @ts-ignore
    <PrimitiveToaster
      toastOptions={{
        duration: 3000,
        // style: {
        //   fontSize: "16px",
        //   color: "rgba(255, 255, 255, 0.8)",
        //   padding: 16,
        //   background: "rgba(25, 14, 44, 1)",
        // },
        success: {
          iconTheme: {
            primary: "rgb(var(--oui-color-success-light))",
            secondary: "rgb(var(--oui-color-base-10))",
          },
          style: {
            background: "rgb(var(--oui-color-base-5))",
          },
        },
        loading: {
          duration: 5000,
          style: {
            background: "rgb(var(--oui-color-base-5))",
          },
        },
        error: {
          iconTheme: {
            primary: "rgb(var(--oui-color-danger))",
            secondary: "rgb(var(--oui-color-base-10))",
          },
          style: {
            background: "rgb(var(--oui-color-base-5))",
          },
        },
        custom: {
          duration: 5000,
          removeDelay: 0,
          position: "top-right",
          style: {
            background: "rgb(var(--oui-color-base-5))",
          },
        },
      }}
      {...props}
      containerClassName={cn(
        "!oui-top-14 xl:!oui-top-16 oui-font-semibold",
        props.className,
      )}
    >
      {(t) => (
        // @ts-ignore
        <ToastBar
          toast={t}
          style={{
            ...t.style,
            color: "rgb(var(--oui-color-base-foreground) / 0.8)",
            borderRadius: "var(--oui-rounded, 8px)",
            padding: "12px 16px",
            wordBreak: "break-all",
            maxWidth: 400,
            boxShadow: "var(--oui-shadow-2, 0 8px 24px rgb(0 0 0 / 0.12))",
          }}
        >
          {({ icon, message }) => {
            let customIcon = icon;
            if (t.type === "error") {
              customIcon = (
                <ToastErrorIcon className="oui-size-4 oui-shrink-0" />
              );
            } else if (t.type === "success") {
              customIcon = <ToastSuccessIcon size={16} />;
            } else if (t.type === "loading") {
              customIcon = (
                <div className="oui-animate-rotate-360 oui-rounded-full">
                  <ToastLoadingIcon className="oui-size-4" />
                </div>
              );
            } else if (t.type === "custom") {
              customIcon = <></>;
            }
            return (
              <div className="oui-flex oui-min-h-8 oui-items-center oui-gap-2 xl:oui-min-h-6">
                {customIcon}
                <div className="oui-text-sm oui-font-semibold">{message}</div>
                {true && (
                  <button
                    onClick={() => toast.dismiss(t.id)}
                    className="oui-hidden md:oui-block"
                  >
                    <CloseIcon
                      size={16}
                      className="oui-text-base-contrast-54"
                    />
                  </button>
                )}
              </div>
            );
          }}
        </ToastBar>
      )}
    </PrimitiveToaster>
  );
};
