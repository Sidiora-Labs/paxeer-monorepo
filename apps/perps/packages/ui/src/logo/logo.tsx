import React, { ElementRef, HTMLAttributes } from "react";

type Elment = ElementRef<"div">;

type LogoProps = HTMLAttributes<Elment> & {
  src: string;
  alt?: string;
  href?: string;
};

const Logo = React.forwardRef<Elment, LogoProps>(({ src, alt, href }, ref) => {
  return (
    <div
      className="logo oui-flex oui-shrink-0 oui-items-center oui-px-3"
      ref={ref}
    >
      <a href={href ?? "/"}>
        <img
          src={src}
          alt={alt}
          className="oui-h-control-sm oui-w-auto oui-object-contain oui-py-2"
        />
      </a>
    </div>
  );
});

Logo.displayName = "LogoElement";

export { Logo };
export type { LogoProps };
