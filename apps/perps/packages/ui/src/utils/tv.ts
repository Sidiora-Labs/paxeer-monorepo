import { createTV } from "tailwind-variants";

export const tv = createTV({
  twMergeConfig: {
    prefix: "oui-",
    // Named sizes from the shared preset, so a later class of the same group
    // replaces an earlier one (e.g. `oui-h-8` and `oui-h-control-md`).
    theme: {
      spacing: [
        "control-xs",
        "control-sm",
        "control-md",
        "control-lg",
        "control-xl",
        "row-book",
        "row-dense",
        "row-table",
        "row-setting",
        "gutter",
        "gutter-dense",
        "pane-gap",
        "panel-header",
        "toolbar",
      ],
      opacity: ["disabled"],
    },
  },
});
