import { useLocation } from '@tanstack/react-router';
import { BinanceSpotBalances } from '@/components/BinanceSpotBalances';
import { ReceivedAlerts } from '@/components/ReceivedAlerts';
import { SpotExperiments } from '@/components/SpotExperiments';
import { useAuth } from '@/lib/authStore';
import { SPOT_EXPERIMENTS_ANCHOR } from '@/lib/spotExperiments';

/**
 * The Journal (DESIGN.md §3.4): stacked sections, the owner's records first and the read-only
 * Binance Spot account data after them. Binance sections appear only once the server has answered,
 * so they come last and their arrival moves nothing already on screen.
 */
export function AccountPanel() {
  const { user } = useAuth();
  const reveal = useLocation({ select: (location) => location.hash === SPOT_EXPERIMENTS_ANCHOR });
  return (
    <section className="journal-page" aria-label="Spot journal">
      <h1 className="workspace-title">Spot journal</h1>
      <p className="workspace-lede">
        Your decision records, beside Binance Spot account data that Popup can only read.
      </p>
      {user && (
        <div className="journal-grid">
          <SpotExperiments userId={user.id} reveal={reveal} />
          <ReceivedAlerts userId={user.id} />
          <BinanceSpotBalances accountContext={user.id} />
        </div>
      )}
    </section>
  );
}
