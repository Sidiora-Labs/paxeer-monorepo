import React from "react";
import { useOrderBookScript } from "./orderBook.script";
import { OrderBook } from "./orderBook.ui";

interface OrderBookWidgetProps {
  className?: string;
  symbol: string;
  height?: number;
}

export const OrderBookWidget: React.FC<OrderBookWidgetProps> = (props) => {
  // Start a new book on a symbol change, before the stream's effect clears
  // the previous levels. A pause only changes the contents of this book.
  return <SymbolOrderBook key={props.symbol} {...props} />;
};

const SymbolOrderBook: React.FC<OrderBookWidgetProps> = (props) => {
  const { className, symbol, height } = props;
  const state = useOrderBookScript({ symbol, height });
  return <OrderBook {...state} className={className} />;
};
