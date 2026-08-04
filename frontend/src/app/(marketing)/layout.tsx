import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Frosty — The AI That Converts Visitors Into Customers',
  description:
    'Frosty deploys intelligent chatbots on your website and WhatsApp — capturing leads, booking meetings, and closing deals 24/7.',
};

export default function MarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Intentionally a plain layout — no ThemeProvider, no dark class
  // The landing page manages its own design system.
  return <>{children}</>;
}
