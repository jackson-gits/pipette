'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { FlaskConical } from 'lucide-react';

const LINKS = [
  { href: '/', label: 'Quote Form' },
  { href: '/admin', label: 'Ops Overview' },
  { href: '/admin/leads', label: 'Leads & Review' },
  { href: '/admin/scoring', label: 'Weight Simulator' },
  { href: '/admin/outbound', label: 'Outbound (100)' },
  { href: '/admin/analytics', label: 'Funnel & Lab' },
];

export function NavBar({ businessName }: { businessName: string }) {
  const pathname = usePathname();

  return (
    <header className="border-b border-slate-200 bg-white sticky top-0 z-30">
      <div className="mx-auto max-w-6xl px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2 font-semibold text-slate-900">
          <FlaskConical className="h-5 w-5 text-teal-700" aria-hidden="true" />
          <span>{businessName}</span>
        </Link>
        <nav aria-label="Primary" className="flex flex-wrap items-center gap-1.5 text-sm">
          {LINKS.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/'
                : item.href === '/admin'
                  ? pathname === '/admin'
                  : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
