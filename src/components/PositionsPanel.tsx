import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../ThemeContext';
import { useDynamicContext } from '@dynamic-labs/sdk-react-core';
import { useOstiumSubgraph } from '../hooks/useOstiumSubgraph';
import { useOstiumCalculations } from '../hooks/useOstiumCalculations';
import { usePriceContext } from '../contexts/PriceContext';
import { getChainConfig, ERC20_ABI, OSTIUM_ABI } from '../utils/ostium/abi';
import { formatPrice } from '../utils/ostium/utils';
import { parseUnits, createWalletClient, custom, createPublicClient, http } from 'viem';
import { useToast } from '../contexts/ToastContext';
import { EditTradeModal } from './EditTradeModal';
import { EditLimitModal } from './EditLimitModal';

// ============================================================================
// 3. POSITIONS PANEL MAIN
// ============================================================================
export const PositionsPanel = () => {
  const theme = useTheme();
  const { themeBg, themeControlBg, themeBorder, themeText, themeTextMuted, buyColor, buyColorBg, sellColor, sellColorBg } = theme;
  
  const { user, primaryWallet, network } = useDynamicContext();
  const address = primaryWallet?.address;

  const [activeTab, setActiveTab] = useState('Open Positions');
  const [filterAsset, setFilterAsset] = useState('All'); 

  const { getOpenTrades, getOrders, getRecentHistory, getPairs } = useOstiumSubgraph();
  const { getTradeLiveMath } = useOstiumCalculations();
  const { addToast } = useToast();
  const { prices, selectedAsset } = usePriceContext(); 

  const [openTrades, setOpenTrades] = useState<any[]>([]);
  const [pendingOrders, setPendingOrders] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [pairsList, setPairsList] = useState<any[]>([]); 
  const [isLoading, setIsLoading] = useState(false);

  // Nouveaux états pour les modales dédiées
  const [activeTradeModal, setActiveTradeModal] = useState<any>(null);
  const [activeLimitModal, setActiveLimitModal] = useState<any>(null);

  const getBaseAsset = (item: any) => {
    if (item.pair?.from) return item.pair.from;
    if (item.raw?.pair?.from) return item.raw.pair.from;
    const pairIdStr = item.pair?.id || item.pairId?.toString();
    const p = pairsList.find(x => x.id === pairIdStr);
    if (p) return p.from;
    if (typeof item.pairId === 'string' && isNaN(Number(item.pairId))) return item.pairId;
    return '';
  };

  const getSymbol = (item: any) => {
    const from = getBaseAsset(item);
    if (from) {
       const to = item.pair?.to || item.raw?.pair?.to || pairsList.find(x => x.from === from)?.to || 'USD';
       return `${from}/${to}`;
    }
    return `Pair #${item.pair?.id || item.pairId || '?'}`;
  };

  const formatDate = (timestamp: any) => {
    if (!timestamp) return '---';
    const d = new Date(timestamp);
    return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')} ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
  };

  // ==================================================
  // MOTEUR D'EXECUTION DES TRANSACTIONS
  // ==================================================
  const executeAction = async (actionType: string, params: any, itemData: any) => {
    try {
      let walletClient;
      if ('getWalletClient' in (primaryWallet?.connector || {})) {
        walletClient = await (primaryWallet?.connector as any).getWalletClient();
      } else if (typeof window !== 'undefined' && 'ethereum' in window) {
        walletClient = createWalletClient({ account: address as `0x${string}`, transport: custom((window as any).ethereum) });
      }
      if (!walletClient) throw new Error("No wallet client found");
      
      const chainIdNum = Number(network) || 421614;
      const chainCfg = getChainConfig(chainIdNum);
      if (!chainCfg || !chainCfg.tradingAddress || !chainCfg.tradingStorageAddress || !chainCfg.usdcAddress) {
          throw new Error("Contrats non configurés pour ce réseau.");
      }

      const pairIndex = Number(itemData.pairId !== undefined ? itemData.pairId : (itemData.pair?.id || '0'));
      const index = Number(itemData.index !== undefined ? itemData.index : (itemData.orderId !== undefined ? itemData.orderId : (itemData.limitID || 0)));
      
      const publicClient = createPublicClient({ chain: chainCfg.chain, transport: http() });
      const feeData = await publicClient.estimateFeesPerGas();
      const gasConfig = feeData.maxFeePerGas ? { maxFeePerGas: (feeData.maxFeePerGas * 150n) / 100n, maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ? (feeData.maxPriorityFeePerGas * 150n) / 100n : undefined } : {};

      let txHash = '';
      let actionName = '';

      if (actionType === 'CLOSE') {
         actionName = 'Close Position';
         let cp = Math.floor(Number(params.percent) * 100);
         if (Number(params.percent) === 100 || Number(params.percent) === 0) cp = 0;

         const baseAsset = getBaseAsset(itemData);
         let marketPriceScaled = 0n;
         if (baseAsset && prices[baseAsset]) {
             marketPriceScaled = parseUnits(itemData.isBuy ? prices[baseAsset].bid.toFixed(4) : prices[baseAsset].ask.toFixed(4), 18);
         }
         txHash = await walletClient.writeContract({ address: chainCfg.tradingAddress as `0x${string}`, abi: OSTIUM_ABI, functionName: 'closeTradeMarket', args: [pairIndex, index, cp, marketPriceScaled, 100n], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
      } 
      else if (actionType === 'TOP_UP') {
         actionName = 'Add Margin';
         const amountScaled = parseUnits(params.amount, 6);
         const approveHash = await walletClient.writeContract({ address: chainCfg.usdcAddress as `0x${string}`, abi: ERC20_ABI, functionName: 'approve', args: [chainCfg.tradingStorageAddress as `0x${string}`, amountScaled], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
         await publicClient.waitForTransactionReceipt({ hash: approveHash });
         txHash = await walletClient.writeContract({ address: chainCfg.tradingAddress as `0x${string}`, abi: OSTIUM_ABI, functionName: 'topUpCollateral', args: [pairIndex, index, amountScaled], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
      }
      else if (actionType === 'REMOVE_MARGIN') {
         actionName = 'Remove Margin';
         txHash = await walletClient.writeContract({ address: chainCfg.tradingAddress as `0x${string}`, abi: OSTIUM_ABI, functionName: 'removeCollateral', args: [pairIndex, index, parseUnits(params.amount, 6)], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
      }
      else if (actionType === 'UPDATE_TP') {
         actionName = 'Update TP';
         const pxScaled = Number(params.price) > 0 ? parseUnits(params.price, 18) : 0n;
         txHash = await walletClient.writeContract({ address: chainCfg.tradingAddress as `0x${string}`, abi: OSTIUM_ABI, functionName: 'updateTp', args: [pairIndex, index, pxScaled], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
      }
      else if (actionType === 'UPDATE_SL') {
         actionName = 'Update SL';
         const pxScaled = Number(params.price) > 0 ? parseUnits(params.price, 18) : 0n;
         txHash = await walletClient.writeContract({ address: chainCfg.tradingAddress as `0x${string}`, abi: OSTIUM_ABI, functionName: 'updateSl', args: [pairIndex, index, pxScaled], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
      }
      else if (actionType === 'UPDATE_LIMIT_ORDER') {
         actionName = 'Update Limit Order';
         const pxScaled = Number(params.targetPrice) > 0 ? parseUnits(params.targetPrice.toString(), 18) : parseUnits(Number(itemData.openPrice).toFixed(4), 18);
         const tpScaled = Number(params.tp) > 0 ? parseUnits(params.tp.toString(), 18) : 0n;
         const slScaled = Number(params.sl) > 0 ? parseUnits(params.sl.toString(), 18) : 0n;
         txHash = await walletClient.writeContract({ address: chainCfg.tradingAddress as `0x${string}`, abi: OSTIUM_ABI, functionName: 'updateOpenLimitOrder', args: [pairIndex, index, pxScaled, tpScaled, slScaled], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
      }
      else if (actionType === 'CANCEL_LIMIT') {
         actionName = 'Cancel Limit Order';
         txHash = await walletClient.writeContract({ address: chainCfg.tradingAddress as `0x${string}`, abi: OSTIUM_ABI, functionName: 'cancelOpenLimitOrder', args: [pairIndex, index], account: address as `0x${string}`, chain: chainCfg.chain as any, ...gasConfig });
      }
      
      const explorerUrl = chainCfg.chain.blockExplorers?.default?.url || 'https://arbiscan.io';
      addToast({ type: 'success', title: actionName, pair: getSymbol(itemData), side: itemData.isBuy ? 'buy' : 'sell', txHash: txHash, message: <a href={`${explorerUrl}/tx/${txHash}`} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', marginTop: '6px', padding: '6px 12px', backgroundColor: '#3b82f6', color: '#fff', borderRadius: '4px', textDecoration: 'none', fontSize: '0.75rem', fontWeight: 500 }}>View on Explorer ↗</a> });
      setActiveTradeModal(null);
      setActiveLimitModal(null);

    } catch (err: any) {
      console.error(err);
      addToast({ type: 'error', title: 'Action Failed', message: err.message?.substring(0, 80) + '...' });
    }
  };

  useEffect(() => {
    if (!address) { setOpenTrades([]); setPendingOrders([]); setHistory([]); setPairsList([]); return; }
    let isMounted = true;
    const fetchAll = async () => {
      setIsLoading(true);
      try {
        const [trades, orders, hist, pList] = await Promise.all([getOpenTrades(address), getOrders(address), getRecentHistory(address, 20), getPairs()]);
        if (isMounted) { setOpenTrades(trades || []); setPendingOrders(orders || []); setHistory(hist || []); setPairsList(pList || []); }
      } catch (err) { console.error(err); } finally { if (isMounted) setIsLoading(false); }
    };
    fetchAll();
    const iv = setInterval(fetchAll, 10000); 
    return () => { isMounted = false; clearInterval(iv); };
  }, [address, getOpenTrades, getOrders, getRecentHistory, getPairs]);

  const filteredTrades = openTrades.filter(t => filterAsset === 'All' || getBaseAsset(t) === filterAsset);
  const filteredOrders = pendingOrders.filter(o => filterAsset === 'All' || getBaseAsset(o) === filterAsset);
  const filteredHistory = history.filter(h => filterAsset === 'All' || getBaseAsset(h) === filterAsset);

  const tabs = [
    { id: 'Open Positions', count: filteredTrades.length },
    { id: 'Pending Orders', count: filteredOrders.length },
    { id: 'History', count: filteredHistory.length },
  ];

  const panelStyle: React.CSSProperties = { backgroundColor: themeBg, display: 'flex', flexDirection: 'column', overflow: 'hidden', borderTop: `1px solid ${themeBorder}`, height: '100%', flexShrink: 0, fontWeight: 300 };
  const thStyle: React.CSSProperties = { padding: '0.4rem 0.8rem', fontWeight: 500, color: themeTextMuted, fontSize: '0.6rem', textTransform: 'uppercase', borderBottom: `1px solid ${themeBorder}` };
  const tdStyle: React.CSSProperties = { padding: '0.4rem 0.8rem', whiteSpace: 'nowrap' };

  // ==================================================
  // RENDERING ROWS
  // ==================================================
  const renderPositionRow = (trade: any) => {
    const symbol = getSymbol(trade);
    const { pnl, pnlPercent, pnlColor, markPrice } = getTradeLiveMath(trade);
    const dynamicPnlColor = pnlColor === 'buyColor' ? buyColor : (pnlColor === 'sellColor' ? sellColor : themeTextMuted);

    return (
      <tr key={trade.tradeID || trade.id} style={{ borderBottom: `1px solid ${themeBorder}`, transition: 'background-color 0.2s' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = themeControlBg} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
        <td style={tdStyle}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: themeText }}>{symbol}</span>
        </td>
        <td style={tdStyle}>
          <span style={{ backgroundColor: trade.isBuy ? buyColorBg : sellColorBg, color: trade.isBuy ? buyColor : sellColor, padding: '2px 6px', borderRadius: '4px', fontSize: '0.55rem', fontWeight: 600 }}>
            {trade.isBuy ? 'LONG' : 'SHORT'} {Number(trade.leverage).toFixed(1)}x
          </span>
        </td>
        <td style={tdStyle} className="font-mono">{Number(trade.tradeNotional || trade.notional || 0).toFixed(4)}</td>
        <td style={tdStyle} className="font-mono">${Number(trade.collateral).toFixed(2)}</td>
        <td style={tdStyle} className="font-mono">{formatPrice(trade.openPrice)}</td>
        <td style={tdStyle} className="font-mono">{markPrice}</td>
        <td style={tdStyle}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
            <span className="font-mono" style={{ color: buyColor, fontSize: '0.6rem' }}>TP: {trade.takeProfitPrice ? formatPrice(trade.takeProfitPrice) : 'None'}</span>
            <span className="font-mono" style={{ color: sellColor, fontSize: '0.6rem' }}>SL: {trade.stopLossPrice ? formatPrice(trade.stopLossPrice) : 'None'}</span>
          </div>
        </td>
        <td style={tdStyle}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px' }}>
            <span className="font-mono" style={{ color: dynamicPnlColor, fontSize: '0.7rem', fontWeight: 600 }}>{pnl}</span>
            <span className="font-mono" style={{ color: dynamicPnlColor, fontSize: '0.55rem' }}>({pnlPercent})</span>
          </div>
        </td>
        <td style={{ ...tdStyle, textAlign: 'right' }}>
          <div style={{ display: 'flex', gap: '0.4rem', justifyContent: 'flex-end' }}>
            <button onClick={() => setActiveTradeModal(trade)} style={{ padding: '0.3rem 0.6rem', backgroundColor: themeControlBg, color: themeText, border: `1px solid ${themeBorder}`, borderRadius: '4px', cursor: 'pointer', fontSize: '0.6rem' }}>Edit</button>
            <button onClick={() => executeAction('CLOSE', { percent: 100 }, trade)} style={{ padding: '0.3rem 0.6rem', backgroundColor: 'transparent', color: sellColor, border: `1px solid ${themeBorder}`, borderRadius: '4px', cursor: 'pointer', fontSize: '0.6rem' }}>Close</button>
          </div>
        </td>
      </tr>
    );
  };

  const renderOrderRow = (order: any) => {
    const symbol = getSymbol(order);
    return (
      <tr key={order.id} style={{ borderBottom: `1px solid ${themeBorder}`, transition: 'background-color 0.2s' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = themeControlBg} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
        <td style={tdStyle}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: themeText }}>{symbol}</span>
        </td>
        <td style={tdStyle}>
          <span style={{ backgroundColor: order.isBuy ? buyColorBg : sellColorBg, color: order.isBuy ? buyColor : sellColor, padding: '2px 6px', borderRadius: '4px', fontSize: '0.55rem', fontWeight: 600, textTransform: 'capitalize' }}>
            {order.limitType} {order.isBuy ? 'LONG' : 'SHORT'} {Number(order.leverage).toFixed(1)}x
          </span>
        </td>
        <td style={tdStyle} className="font-mono">{Number(order.tradeNotional || order.notional || 0).toFixed(4)}</td>
        <td style={tdStyle} className="font-mono">${Number(order.collateral).toFixed(2)}</td>
        <td style={tdStyle} className="font-mono">{formatPrice(order.openPrice)}</td>
        <td style={tdStyle}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
            <span className="font-mono" style={{ color: buyColor, fontSize: '0.6rem' }}>TP: {order.takeProfitPrice ? formatPrice(order.takeProfitPrice) : 'None'}</span>
            <span className="font-mono" style={{ color: sellColor, fontSize: '0.6rem' }}>SL: {order.stopLossPrice ? formatPrice(order.stopLossPrice) : 'None'}</span>
          </div>
        </td>
        <td style={{ ...tdStyle, textAlign: 'right' }}>
          <div style={{ display: 'flex', gap: '0.4rem', justifyContent: 'flex-end' }}>
            <button onClick={() => setActiveLimitModal(order)} style={{ padding: '0.3rem 0.6rem', backgroundColor: themeControlBg, color: themeText, border: `1px solid ${themeBorder}`, borderRadius: '4px', cursor: 'pointer', fontSize: '0.6rem' }}>Edit</button>
            <button onClick={() => executeAction('CANCEL_LIMIT', {}, order)} style={{ padding: '0.3rem 0.6rem', backgroundColor: 'transparent', color: sellColor, border: `1px solid ${themeBorder}`, borderRadius: '4px', cursor: 'pointer', fontSize: '0.6rem' }}>Cancel</button>
          </div>
        </td>
      </tr>
    );
  };

  const renderHistoryRow = (hist: any) => {
    const symbol = getSymbol(hist);
    const profit = Number(hist.profitPercent || 0);
    const pnlColor = profit > 0 ? buyColor : (profit < 0 ? sellColor : themeText);
    return (
      <tr key={hist.id} style={{ borderBottom: `1px solid ${themeBorder}`, transition: 'background-color 0.2s' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = themeControlBg} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
        <td style={{ ...tdStyle, color: themeTextMuted, fontSize: '0.6rem' }}>{formatDate(hist.timestamp)}</td>
        <td style={tdStyle}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: themeText }}>{symbol}</span>
        </td>
        <td style={tdStyle}>
          <span style={{ color: hist.isBuy ? buyColor : sellColor, fontSize: '0.6rem' }}>
            {hist.orderType} {hist.isBuy ? 'LONG' : 'SHORT'}
          </span>
        </td>
        <td style={tdStyle} className="font-mono">{hist.orderAction}</td>
        <td style={tdStyle} className="font-mono">${formatPrice(hist.price)}</td>
        <td style={{ ...tdStyle, textAlign: 'right' }}>
          <span className="font-mono" style={{ color: pnlColor, fontWeight: 600 }}>{profit > 0 ? `+${profit.toFixed(2)}` : profit.toFixed(2)}%</span>
        </td>
      </tr>
    );
  };

  return (
    <div style={panelStyle}>

      {/* Header Tabs & Filters */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: `1px solid ${themeBorder}`, height: '32px', padding: '0 1rem', flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: '1.5rem', height: '100%' }}>
          {tabs.map(tab => (
            <div key={tab.id} onClick={() => setActiveTab(tab.id)} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.65rem', cursor: 'pointer', color: activeTab === tab.id ? themeText : themeTextMuted, borderBottom: activeTab === tab.id ? `1px solid ${themeText}` : '1px solid transparent' }}>
              <span style={{ fontWeight: activeTab === tab.id ? 400 : 300 }}>{tab.id}</span>
              <span style={{ opacity: 0.5 }}>({tab.count})</span>
            </div>
          ))}
        </div>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {isLoading && <span style={{ color: themeTextMuted, fontSize: '0.6rem' }}>Loading...</span>}
          
          {/* Bouton Portfolio */}
          <button 
            onClick={() => window.location.href = '/portfolio'} 
            style={{ 
              height: '24px', 
              padding: '0 8px', 
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              backgroundColor: themeBg, border: `1px solid ${themeBorder}`, borderRadius: '4px', 
              color: themeText, fontSize: '0.6rem', cursor: 'pointer', transition: 'all 0.15s',
              boxSizing: 'border-box'
            }}
          >
            Portfolio ↗
          </button>
          
          {/* Bloc Filtres */}
          <div style={{ 
            height: '24px', 
            display: 'flex', backgroundColor: themeBg, border: `1px solid ${themeBorder}`, 
            borderRadius: '4px', overflow: 'hidden', fontSize: '0.6rem',
            boxSizing: 'border-box'
          }}>
            <div 
              onClick={() => setFilterAsset('All')} 
              style={{ 
                padding: '0 8px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                backgroundColor: filterAsset === 'All' ? themeControlBg : 'transparent', 
                color: filterAsset === 'All' ? themeText : themeTextMuted, 
                cursor: 'pointer', borderRight: `1px solid ${themeBorder}` 
              }}
            >
              All
            </div>
            <div 
              onClick={() => setFilterAsset(selectedAsset)} 
              style={{ 
                padding: '0 8px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                backgroundColor: filterAsset === selectedAsset ? themeControlBg : 'transparent', 
                color: filterAsset === selectedAsset ? themeText : themeTextMuted, 
                cursor: 'pointer' 
              }}
            >
              {selectedAsset}
            </div>
          </div>
          
        </div>
      </div>

      {/* List Content (Table Format) */}
      <div className="hide-scrollbar" style={{ flex: 1, overflowX: 'auto', overflowY: 'auto' }}>
        <style>{`
          .hide-scrollbar::-webkit-scrollbar { display: none; }
          .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
        `}</style>

        {!address ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: themeTextMuted, fontSize: '0.75rem' }}>Please connect your wallet to view your positions.</div>
        ) : (
          <table style={{ width: '100%', minWidth: '850px', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.7rem' }}>
            
            {activeTab === 'Open Positions' && (
              <>
                <thead>
                  <tr>
                    <th style={thStyle}>Asset</th>
                    <th style={thStyle}>Side</th>
                    <th style={thStyle}>Size</th>
                    <th style={thStyle}>Margin</th>
                    <th style={thStyle}>Entry</th>
                    <th style={thStyle}>Mark</th>
                    <th style={thStyle}>TP / SL</th>
                    <th style={thStyle}>PNL</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTrades.length > 0 
                    ? filteredTrades.map(renderPositionRow) 
                    : <tr><td colSpan={9} style={{ padding: '2rem', textAlign: 'center', color: themeTextMuted }}>No open positions.</td></tr>}
                </tbody>
              </>
            )}

            {activeTab === 'Pending Orders' && (
              <>
                <thead>
                  <tr>
                    <th style={thStyle}>Asset</th>
                    <th style={thStyle}>Type & Side</th>
                    <th style={thStyle}>Size</th>
                    <th style={thStyle}>Margin</th>
                    <th style={thStyle}>Target Price</th>
                    <th style={thStyle}>TP / SL</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.length > 0 
                    ? filteredOrders.map(renderOrderRow) 
                    : <tr><td colSpan={7} style={{ padding: '2rem', textAlign: 'center', color: themeTextMuted }}>No pending orders.</td></tr>}
                </tbody>
              </>
            )}

            {activeTab === 'History' && (
              <>
                <thead>
                  <tr>
                    <th style={thStyle}>Time</th>
                    <th style={thStyle}>Asset</th>
                    <th style={thStyle}>Type & Side</th>
                    <th style={thStyle}>Action</th>
                    <th style={thStyle}>Price</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Profit %</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistory.length > 0 
                    ? filteredHistory.map(renderHistoryRow) 
                    : <tr><td colSpan={6} style={{ padding: '2rem', textAlign: 'center', color: themeTextMuted }}>No history available.</td></tr>}
                </tbody>
              </>
            )}

          </table>
        )}
      </div>

      {/* Integration Modales */}
      {(() => {
        const orderFormContainer = document.getElementById('order-form-container');
        const symbol = activeTradeModal ? getSymbol(activeTradeModal) : '';
        const tradePriceData = prices[symbol];
        const isMarketOpen = tradePriceData ? (tradePriceData.isMarketOpen && !tradePriceData.isDayTradingClosed) : true;
        
        const modalEl = (
          <EditTradeModal 
            inline={!!orderFormContainer}
            isOpen={!!activeTradeModal} 
            onClose={() => setActiveTradeModal(null)} 
            trade={activeTradeModal} 
            symbol={symbol}
            liveMath={activeTradeModal ? getTradeLiveMath(activeTradeModal) : {}}
            onAction={(type: string, params: any) => executeAction(type, params, activeTradeModal)}
            theme={theme}
            isMarketOpen={isMarketOpen}
          />
        );
        return activeTradeModal && orderFormContainer ? createPortal(modalEl, orderFormContainer) : modalEl;
      })()}

      {(() => {
        const orderFormContainer = document.getElementById('order-form-container');
        const symbol = activeLimitModal ? getSymbol(activeLimitModal) : '';
        const limitPriceData = prices[symbol];
        const isMarketOpen = limitPriceData ? (limitPriceData.isMarketOpen && !limitPriceData.isDayTradingClosed) : true;

        const limitModalEl = (
          <EditLimitModal 
            inline={!!orderFormContainer}
            isOpen={!!activeLimitModal} 
            onClose={() => setActiveLimitModal(null)} 
            order={activeLimitModal} 
            symbol={symbol}
            onAction={(type: string, params: any) => executeAction(type, params, activeLimitModal)}
            theme={theme}
          />
        );
        return activeLimitModal && orderFormContainer ? createPortal(limitModalEl, orderFormContainer) : limitModalEl;
      })()}

    </div>
  );
};