import {
  createContext,
  createElement,
  useContext,
  type ReactNode,
} from 'react';
import type { TradeDeployment } from './providers';

const TradeExecutionContext = createContext<TradeDeployment | undefined>(
  undefined,
);
export function TradeExecutionProvider({
  deployment,
  children,
}: {
  deployment?: TradeDeployment;
  children: ReactNode;
}) {
  return createElement(
    TradeExecutionContext.Provider,
    { value: deployment },
    children,
  );
}
export function useTradeExecutionDeployment() {
  return useContext(TradeExecutionContext);
}
export function useRequiredTradeExecutionDeployment() {
  const deployment = useTradeExecutionDeployment();
  if (!deployment)
    throw new Error('Attested trade execution authority unavailable');
  return deployment;
}
