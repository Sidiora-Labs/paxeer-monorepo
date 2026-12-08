import { cn, Flex } from "@paxeer-network/ui";

export const FlexCell = (props: {
  children: React.ReactNode;
  className?: string;
}) => {
  return (
    <Flex
      direction={"column"}
      justify={"center"}
      itemAlign={"start"}
      className={cn("oui-h-8 oui-text-2xs", props.className)}
    >
      {props.children}
    </Flex>
  );
};
