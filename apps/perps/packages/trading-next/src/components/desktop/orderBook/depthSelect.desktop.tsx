import { FC, useMemo } from "react";
import { Box, Select } from "@paxeer-network/ui";

interface DesktopDepthSelectProps {
  depths: string[];
  value?: string;
  onChange?: (depth: number) => void;
}

export const DesktopDepthSelect: FC<DesktopDepthSelectProps> = (props) => {
  const options = useMemo(() => {
    return props.depths.map((d) => ({
      value: d,
      label: `${d}`,
    }));
  }, [props.depths]);

  return (
    <Box className="oui-min-w-14">
      <Select.options
        options={options}
        size={"xs"}
        variant="contained"
        value={props.value}
        onValueChange={(value: any) => {
          props.onChange?.(value);
        }}
      />
    </Box>
  );
};
