import FirstBuy from './order-create'
import '@/app/globals.css'
import {createRoot} from 'react-dom/client'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import TradePanel from '@/widgets/trading/trade-panel'
import SwapPanel from '@/widgets/swap/swap-panel'
import {QuickTradeCard} from '@/widgets/terminal/right-rail/quick-trade-card'
import {ChainTradeProvider,TradeExecutionProvider,productionTradeDeployment} from '@/widgets/trading/transaction-controls/providers'
import {install,pool} from './order-wallet'
install(ChainTradeProvider)
const tab=location.pathname.slice(1)
const panel=tab==='create'?<FirstBuy/>:tab==='swap'?<SwapPanel/>:tab==='terminal'?<QuickTradeCard poolAddress={pool} preset={{buyAmounts:['1','5','10'],sellPercents:[25,50,100],slippageBps:100}}/>:<TradePanel poolAddress={pool}/>
createRoot(document.querySelector('main')).render(<QueryClientProvider client={new QueryClient()}><TradeExecutionProvider deployment={productionTradeDeployment}>{panel}</TradeExecutionProvider></QueryClientProvider>)
