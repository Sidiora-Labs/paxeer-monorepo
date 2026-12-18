import { FC, useEffect, useRef, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Button } from "@paxeer-network/ui";
import jsQR from "jsqr";

type ScannerProps = {
  onSuccess?: (data: string) => void;
};

export const QRCODE_WIDTH = 320;
export const QRCODE_HEIGHT = 320;
const RATIO = 2;

/**
 * QR Code Scanner
 * reference https://github.com/cozmo/jsQR/blob/master/docs/index.html
 */
export const QRCodeScanner: FC<ScannerProps> = (props) => {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const frame = useRef<number>();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const tick = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const ctx = canvas.getContext("2d")!;

    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      const videoWidth = video.videoWidth;
      const videoHeight = video.videoHeight;

      const canvasAspectRatio = canvas.width / canvas.height;
      const videoAspectRatio = videoWidth / videoHeight;

      let sx, sy, sWidth, sHeight;

      if (videoAspectRatio > canvasAspectRatio) {
        // The video is wide. Crop the left and right sides
        sHeight = videoHeight;
        sWidth = videoHeight * canvasAspectRatio;
        sx = (videoWidth - sWidth) / 2;
        sy = 0;
      } else {
        // The video is high. Crop the top and bottom sides
        sWidth = videoWidth;
        sHeight = videoWidth / canvasAspectRatio;
        sx = 0;
        sy = (videoHeight - sHeight) / 2;
      }

      ctx.drawImage(
        video,
        sx,
        sy,
        sWidth,
        sHeight,
        0,
        0,
        canvas.width,
        canvas.height,
      );

      // ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const res = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "dontInvert",
      });

      if (res?.data) {
        props.onSuccess?.(res.data);
      }
    }
    frame.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (failed || !video) return;
    let disposed = false;
    let stream: MediaStream | undefined;
    const stop = () => {
      stream?.getTracks().forEach((track) => track.stop());
      if (video.srcObject === stream) video.srcObject = null;
    };

    async function startCamera(element: HTMLVideoElement) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "environment",
            width: { ideal: QRCODE_WIDTH * RATIO },
            height: { ideal: QRCODE_HEIGHT * RATIO },
          },
        });
        // Permission may arrive after the sheet has closed.
        if (disposed) return stop();
        element.srcObject = stream;
        await element.play();
        if (!disposed) frame.current = requestAnimationFrame(tick);
      } catch {
        stop();
        if (!disposed) setFailed(true);
      }
    }

    void startCamera(video);
    return () => {
      disposed = true;
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      stop();
    };
  }, [failed]);

  if (failed) {
    return (
      <div className="oui-relative oui-z-10 oui-flex oui-h-full oui-flex-col oui-items-center oui-justify-center oui-gap-4 oui-rounded-2xl oui-bg-base-10 oui-px-6 oui-text-center">
        <p role="alert">{t("linkDevice.scanQRCode.cameraUnavailable")}</p>
        <Button color="gray" size="sm" onClick={() => setFailed(false)}>
          {t("linkDevice.scanQRCode.retry")}
        </Button>
      </div>
    );
  }

  return (
    <>
      <video
        ref={videoRef}
        muted
        playsInline
        width={QRCODE_WIDTH}
        height={QRCODE_HEIGHT}
        className="oui-hidden oui-rounded-2xl oui-bg-base-10"
      />
      <canvas
        ref={canvasRef}
        width={QRCODE_WIDTH * RATIO}
        height={QRCODE_HEIGHT * RATIO}
        style={{ width: QRCODE_WIDTH, height: QRCODE_HEIGHT }}
        className="oui-rounded-2xl oui-bg-base-10"
      />
    </>
  );
};
