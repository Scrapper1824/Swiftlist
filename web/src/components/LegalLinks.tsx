import { Link } from "react-router-dom";

const LINKS = [["/privacy", "Privacy"], ["/terms", "Terms"], ["/copyright", "Copyright"]] as const;

/** On every page, so the policies are always one tap away. */
export function LegalLinks({ center }: { center?: boolean }) {
  return (
    <nav aria-label="Legal" className={`flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted ${center ? "justify-center" : ""}`}>
      {LINKS.map(([to, label]) => <Link key={to} to={to} className="py-1 transition-colors hover:text-ink">{label}</Link>)}
    </nav>
  );
}
