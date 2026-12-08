import { FC } from "react";
import * as CollapsiblePrimitive from "@radix-ui/react-collapsible";
import { cn } from "..";

const Collapsible = CollapsiblePrimitive.Root;

const CollapsibleTrigger = CollapsiblePrimitive.CollapsibleTrigger;

const CollapsibleContent: FC<CollapsiblePrimitive.CollapsibleContentProps> = (
  props,
) => {
  return (
    <CollapsiblePrimitive.CollapsibleContent
      {...props}
      className={cn(
        props.className,
        "oui-overflow-hidden data-[state=closed]:oui-animate-collapsible-up data-[state=closed]:oui-duration-150 data-[state=open]:oui-animate-collapsible-down data-[state=open]:oui-duration-200",
      )}
    ></CollapsiblePrimitive.CollapsibleContent>
  );
};

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
