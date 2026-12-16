import React from "react";
import { registerSimpleDialog, registerSimpleSheet } from "@paxeer-network/ui";
import {
  useMarginModeSettingsScript,
  type MarginModeSettingsScriptOptions,
} from "./marginModeSettings.script";
import { MarginModeSettings } from "./marginModeSettings.ui";

export type MarginModeSettingsWidgetProps = MarginModeSettingsScriptOptions;

export const MarginModeSettingsWidget: React.FC<
  MarginModeSettingsWidgetProps
> = (props) => {
  const state = useMarginModeSettingsScript(props);

  return (
    <MarginModeSettings {...state} onSetMarginMode={state.onSetMarginMode} />
  );
};

export const MarginModeSettingsSheetId = "MarginModeSettingsSheetId";
export const MarginModeSettingsDialogId = "MarginModeSettingsDialogId";

registerSimpleSheet(MarginModeSettingsSheetId, MarginModeSettingsWidget, {
  title: undefined,
  closable: false,
  classNames: {
    content: "oui-bg-transparent !oui-px-0 !oui-py-0 oui-top-24 oui-bottom-0",
    // SheetBody must be full height, otherwise child `h-full`/flex layout can't allocate space
    // and footer may be pushed out of viewport.
    body: "oui-p-0 oui-h-full",
    overlay:
      "!oui-bg-scrim/[0.48] [[data-oui-theme=light]_&]:!oui-bg-scrim/[0.26]",
  },
});

registerSimpleDialog(MarginModeSettingsDialogId, MarginModeSettingsWidget, {
  title: undefined,
  closable: false,
  classNames: {
    // 420 dialog on desktop.
    content: "oui-max-w-md oui-bg-transparent !oui-px-0",
    body: "oui-p-0",
    overlay:
      "!oui-bg-scrim/[0.48] [[data-oui-theme=light]_&]:!oui-bg-scrim/[0.26]",
  },
});
