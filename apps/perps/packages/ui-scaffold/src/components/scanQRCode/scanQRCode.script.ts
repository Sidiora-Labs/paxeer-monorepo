import { useState } from "react";
import { useAppContext } from "@paxeer-network/react-app";

export type UseScanQRCodeScriptReturn = ReturnType<typeof useScanQRCodeScript>;

export const useScanQRCodeScript = () => {
  const [open, setOpen] = useState(false);
  const { widgetConfigs } = useAppContext();
  const showDialog = () => {
    setOpen(true);
  };

  const hideDialog = () => {
    setOpen(false);
  };

  const onScanSuccess = (url: string) => {
    if (!isValidURL(url)) {
      return;
    }
    const { onSuccess } = widgetConfigs?.scanQRCode || {};
    if (typeof onSuccess === "function") {
      onSuccess(url);
    } else {
      window.location.href = url;
    }
  };

  return {
    open,
    onOpenChange: setOpen,
    showDialog,
    hideDialog,
    onScanSuccess,
  };
};

function isValidURL(str: string) {
  try {
    const url = new URL(str);
    return ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}
