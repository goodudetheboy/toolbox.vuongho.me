import { isIos } from '../lib/install';

// For browsers that won't show their own install prompt (every iPhone browser,
// Firefox, or Chrome before it decides the app is installable): how to do it by hand.
export default function InstallSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="stats" role="dialog" aria-label="Install">
      <div className="stats-head">
        <div className="label">INSTALL</div>
        <button className="flip" onClick={onClose} aria-label="Close">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square" aria-hidden="true">
            <path d="M5 5l14 14M19 5L5 19" />
          </svg>
        </button>
      </div>
      <ol className="install-steps">
        {isIos() ? (
          <>
            <li>TAP THE SHARE BUTTON (THE SQUARE WITH AN ARROW UP)</li>
            <li>SCROLL DOWN, TAP ADD TO HOME SCREEN</li>
            <li>TAP ADD</li>
          </>
        ) : (
          <>
            <li>OPEN YOUR BROWSER’S MENU (⋮)</li>
            <li>TAP INSTALL APP OR ADD TO HOME SCREEN</li>
          </>
        )}
      </ol>
      <div className="small">BUS THEN OPENS FROM YOUR HOME SCREEN, FULL SCREEN, STRAIGHT ON YOUR TRIP.</div>
    </div>
  );
}
