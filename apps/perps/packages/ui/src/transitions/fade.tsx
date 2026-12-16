import { Slot } from "@radix-ui/react-slot";
import { FC, PropsWithChildren } from "react";
import { cnBase } from "tailwind-variants";

export interface FadeProps extends React.HTMLAttributes<HTMLDivElement> {
  in: boolean;
  asChild?: boolean;
}

export const Fade: FC<PropsWithChildren<FadeProps>> = (props) => {
  const { in: inProp, className, asChild = false, ...rest } = props;
  const Comp = asChild ? Slot : "div";
  return (
    <Comp
      className={cnBase(
        inProp
          ? "oui-animate-in oui-fade-in-0 oui-duration-200 oui-ease-out"
          : "oui-animate-out oui-fade-out-0 oui-duration-150 oui-ease-in oui-fill-mode-forwards",
        className,
      )}
      {...rest}
    />
  );
};
