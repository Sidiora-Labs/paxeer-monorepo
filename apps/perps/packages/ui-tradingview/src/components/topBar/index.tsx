import React from "react";

const TopBar: React.FC<React.PropsWithChildren> = (props) => {
  return (
    <div className="top-toolbar oui-flex oui-h-10 oui-w-full oui-shrink-0 oui-items-center oui-justify-between oui-border-b oui-border-line oui-px-4 md:oui-justify-start xl:oui-h-toolbar xl:oui-overflow-x-auto xl:oui-px-3 xl:oui-hide-scrollbar xl:[&>*]:oui-min-w-max">
      {props.children}
    </div>
  );
};

export default TopBar;
