import AppShell from '@/components/layout/AppShell'
import PageTitle from '@/components/layout/PageTitle'
import AccessibleControls from '@/components/layout/AccessibleControls'

export default function ProtectedLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <AppShell>
      <PageTitle />
      <AccessibleControls />
      {children}
    </AppShell>
  )
}
