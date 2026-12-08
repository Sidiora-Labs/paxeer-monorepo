import { FC } from "react";
import { API } from "@paxeer-network/types";
import { AnnouncementContent } from "../components/announcementCenter/announcementCenter.ui";

export const AnnouncementCenterUI: FC<{
  dataSource: API.AnnouncementRow[];
  current: string | number | null;
  setCurrent: (current: string | number | null) => void;
  onItemClick: (url: string) => void;
}> = (props) => {
  const { dataSource, current, setCurrent, onItemClick } = props;
  return (
    <div className="oui-m-2 oui-rounded oui-bg-base-9 oui-px-1 oui-py-2">
      <AnnouncementContent
        dataSource={dataSource}
        current={current}
        onExpandToggle={setCurrent}
        onItemClick={onItemClick}
        showDivider
      />
    </div>
  );
};
