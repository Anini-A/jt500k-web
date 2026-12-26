import type { Metadata, Viewport } from 'next'
import { Manrope } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import BottomNav from '@/components/BottomNav'
import AddTransactionButton from '@/components/AddTransactionButton'
import MomentBanner from '@/components/MomentBanner'
import CapacitorInit from '@/components/CapacitorInit'
import SheetGestures from '@/components/SheetGestures'
import GlassTilt from '@/components/GlassTilt'
import './globals.css'

// Geometric grotesque in the same family of shapes as the Wealthsimple brand sans,
// picked for its figures: the 1 and 7 stay distinct at 11px, which is the size most of
// this app's numbers are set at. Paired with tabular figures in globals.css.
const manrope = Manrope({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-sans',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Journey to 500K',
  description: 'Household net-worth tracker on the road to $500K.',
  manifest: '/manifest.webmanifest',
  // translucent status bar → the app fills the full screen, content flows under the status bar
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'Journey 500K' },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#dfe3ea' },
    { media: '(prefers-color-scheme: dark)', color: '#07080b' },
  ],
  width: 'device-width',
  initialScale: 1,
  // iOS zooms the page when a field under 16px is focused and never zooms back.
  // maximumScale 1 stops that auto-zoom; iOS still lets people pinch-zoom by hand
  // (it ignores the cap for user gestures), so accessibility is kept.
  maximumScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>
        {children}
        <MomentBanner />
        <AddTransactionButton trigger={false} />
        <BottomNav />
        <CapacitorInit />
        <SheetGestures />
        <GlassTilt />
        <Analytics />
      </body>
    </html>
  )
}
