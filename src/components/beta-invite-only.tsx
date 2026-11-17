import Link from "next/link";
import AuthNav from "./auth-nav";
import BrandLogo from "./brand-logo";

/** T0080: shown in place of the dashboard to a signed-in account that is not on the beta invite list. */
export default function BetaInviteOnly() {
  return (
    <div className="dashboard">
      <header className="dashboard-topbar">
        <Link className="wordmark" href="/" aria-label="HUGRPT home">
          <BrandLogo variant="mark" decorative />
        </Link>
        <nav className="dashboard-topbar-nav" aria-label="Account">
          <AuthNav variant="menu" />
        </nav>
      </header>
      <main id="main-content" className="beta-invite-only">
        <p className="auth-kicker">Invite-only beta</p>
        <h1>HUGRPT is in an invite-only beta.</h1>
        <p>This account isn&apos;t on the invite list yet. If you were invited, log out and sign in with the email address your invitation was sent to.</p>
        <p>The beta is for adults aged 18 or older.</p>
        <p><Link href="/data-handling">How your paper data is handled</Link></p>
      </main>
    </div>
  );
}
