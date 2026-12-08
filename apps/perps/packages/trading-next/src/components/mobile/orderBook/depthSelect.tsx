import { FC, useMemo } from "react";
import { Box, Picker } from "@paxeer-network/ui";

interface DepthSelectProps {
  depth: ReadonlyArray<string> | string[];
  value?: string;
  onChange?: (depth: number) => void;
}

export const DepthSelect: FC<DepthSelectProps> = (props) => {
  const options = useMemo(() => {
    return props.depth.map((d) => ({
      value: d,
      label: `${d}`,
    }));
  }, [props.depth]);
  return (
    <Box
      id="oui-order-book-depth"
      className="oui-orderBook-depth oui-w-full oui-pt-2"
    >
      {/* <Select size={"small"} value={"0.001"} /> */}
      <Picker
        options={options}
        size={"md"}
        value={props.value}
        className="oui-w-fit oui-rounded-full oui-border-0 oui-bg-base-6 oui-text-xs oui-font-semibold oui-text-base-contrast"
        onValueChange={(value) => {
          //
          props.onChange?.(value);
        }}
      />
    </Box>
  );
};
