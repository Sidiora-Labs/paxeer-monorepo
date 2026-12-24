import { API } from "@paxeer-network/types";
import { TabType } from "../../orders.widget";
import { EditBtnWidget } from "../mobile/editBtn/editBtn.widget";
import { useOrderCellScript } from "../mobile/orderCell.script";

export function PendingEditButton({ order }: { order: API.AlgoOrderExt }) {
  const state = useOrderCellScript({
    item: order,
    index: 0,
    type: TabType.pending,
  });
  return <EditBtnWidget state={state} />;
}
