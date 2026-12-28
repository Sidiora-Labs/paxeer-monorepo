"use client";

import { FC } from "react";
import {
  ToastBar,
  toast,
  Toaster as PrimitiveToaster,
  ToastOptions,
} from "react-hot-toast";
import { CloseIcon, cn } from "..";
import { cue, sinceGesture } from "../feel";
import {
  ToastErrorIcon,
  ToastLoadingIcon,
  ToastSuccessIcon,
} from "../icon/toasterIcons";

interface ToastProps extends ToastOptions {}

// A success or error toast is the outcome of a person's action only when it is
// raised soon after their last gesture; a toast from page load or live data is
// silent. Each raised toast plays at most once: re-renders of the same id are
// skipped (a toast raised again under a fixed id is a new raise).
const OUTCOME_WINDOW_MS = 3000;
const cuedToasts = new Set<string>();

function cueOutcome(
  t: { id: string; createdAt: number },
  name: "success" | "error",
) {
  try {
    const raise = `${t.id}@${t.createdAt}`;
    if (cuedToasts.has(raise)) return;
    cuedToasts.add(raise);
    if (cuedToasts.size > 50) {
      cuedToasts.delete(cuedToasts.values().next().value as string);
    }
    if (sinceGesture() <= OUTCOME_WINDOW_MS) cue(name);
  } catch {
    // feedback never breaks the toast
  }
}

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
          style: {},
        },
        loading: {
          duration: 5000,
          style: {},
        },
        error: {
          duration: 8000,
          iconTheme: {
            primary: "rgb(var(--oui-color-danger))",
            secondary: "rgb(var(--oui-color-base-10))",
          },
          style: {},
        },
        custom: {
          duration: 5000,
          removeDelay: 0,
          position: "top-right",
          style: {},
        },
      }}
      {...props}
      containerClassName={cn(
        "!oui-top-14 xl:!oui-top-16 oui-font-semibold",
        // Toast bar fill: base-6 in the dark theme, inverse in the light theme.
        "[&>div>div:has([role=status])]:oui-bg-base-6 [&>div>div:has([role=status])]:oui-text-base-contrast-80",
        "[[data-oui-theme=light]_&>div>div:has([role=status])]:oui-bg-base-contrast [[data-oui-theme=light]_&>div>div:has([role=status])]:oui-text-base-10",
        props.className,
      )}
    >
      {(t) => (
        // @ts-ignore
        <ToastBar
          toast={t}
          style={{
            ...t.style,
            borderRadius: "var(--oui-rounded, 8px)",
            padding: "12px 16px",
            wordBreak: "normal",
            overflowWrap: "anywhere",
            maxWidth: 400,
            boxShadow: "var(--oui-shadow-2, 0 8px 24px rgb(0 0 0 / 0.12))",
          }}
        >
          {({ icon, message }) => {
            let customIcon = icon;
            if (t.type === "error") {
              cueOutcome(t, "error");
              customIcon = (
                <ToastErrorIcon className="oui-size-4 oui-shrink-0" />
              );
            } else if (t.type === "success") {
              cueOutcome(t, "success");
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
                      className="oui-text-base-contrast-54 [[data-oui-theme=light]_&]:oui-text-base-10"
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
