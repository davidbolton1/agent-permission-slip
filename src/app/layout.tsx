import './globals.css';
import type { ReactNode } from 'react';

export const metadata = {
  title: 'Sable Concierge: approve A, execute A',
  description: 'Sample for the Auth0 blog post on forged agent approvals',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
