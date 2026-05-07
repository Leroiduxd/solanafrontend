import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';

// ── Testnet chain IDs ──────────────────────────────────────────────────────────
const TESTNET_CHAIN_IDS = new Set([421614, 688689]);

interface NetworkContextValue {
  chainId: number;
  isTestnet: boolean;
}

const NetworkContext = createContext<NetworkContextValue>({
  chainId: 42161,
  isTestnet: false,
});

export const NetworkProvider = ({ children }: { children: ReactNode }) => {
  const [chainId, setChainId] = useState<number>(42161);

  useEffect(() => {
    const detect = async () => {
      try {
        const eth = (window as any).ethereum;
        if (!eth) return;
        const hex: string = await eth.request({ method: 'eth_chainId' });
        setChainId(parseInt(hex, 16));
      } catch {}
    };
    detect();

    const eth = (window as any).ethereum;
    if (!eth) return;
    const handler = (hex: string) => setChainId(parseInt(hex, 16));
    eth.on('chainChanged', handler);
    return () => eth.removeListener?.('chainChanged', handler);
  }, []);

  const isTestnet = TESTNET_CHAIN_IDS.has(chainId);

  return (
    <NetworkContext.Provider value={{ chainId, isTestnet }}>
      {children}
    </NetworkContext.Provider>
  );
};

export const useNetwork = () => useContext(NetworkContext);
