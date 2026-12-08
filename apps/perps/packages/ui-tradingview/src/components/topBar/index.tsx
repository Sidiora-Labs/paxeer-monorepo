import React from "react";

const TopBar: React.FC<React.PropsWithChildren> = (props) => {
  return (
    <div className="top-toolbar oui-flex oui-h-toolbar oui-w-full oui-shrink-0 oui-items-center oui-justify-between oui-border-b oui-border-line oui-px-2 md:oui-justify-start md:oui-px-3">
      {props.children}
    </div>
  );
};

export default TopBar;
