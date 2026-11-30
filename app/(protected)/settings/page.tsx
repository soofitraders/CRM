'use client'

import { COMPANY_NAME } from '@/lib/constants/brand'
import { useState, useEffect } from 'react'
import { useSession } from 'next-auth/react'
import SectionCard from '@/components/ui/SectionCard'
import { getCurrentUser, hasRole } from '@/lib/auth'
import ClearDatabaseButton from '@/components/admin/ClearDatabaseButton'
import SelectiveDataDeletion from '@/components/admin/SelectiveDataDeletion'

interface Settings {
  _id?: string
  companyName: string
  logoUrl?: string
  invoiceLogoUrl?: string
  defaultCurrency: string
  timezone: string
  defaultTaxPercent: number
}

interface NotificationPreferences {
  emailNotifications: boolean
  smsNotifications: boolean
}

export default function SettingsPage() {
  const { data: session } = useSession()
  const [settings, setSettings] = useState<Settings>({
    companyName: COMPANY_NAME,
    logoUrl: '/logo.png',
    invoiceLogoUrl: '/logo.png',
    defaultCurrency: 'AED',
    timezone: 'Asia/Dubai',
    defaultTaxPercent: 5,
  })
  const [logoPreview, setLogoPreview] = useState<string>('')
  const [invoiceLogoPreview, setInvoiceLogoPreview] = useState<string>('')
  const [isUploadingLogo, setIsUploadingLogo] = useState(false)
  const [isUploadingInvoiceLogo, setIsUploadingInvoiceLogo] = useState(false)
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    emailNotifications: true,
    smsNotifications: false,
  })
  const [isLoading, setIsLoading] = useState(true)
  const [isSavingSettings, setIsSavingSettings] = useState(false)
  const [isSavingPreferences, setIsSavingPreferences] = useState(false)
  const [userRole, setUserRole] = useState<string>('')
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    fetchSettings()
    fetchPreferences()
    fetchUserRole()
  }, [])

  const fetchSettings = async () => {
    try {
      const response = await fetch('/api/settings')
      if (response.ok) {
        const data = await response.json()
        setSettings(data.settings)
        if (data.settings.logoUrl) {
          setLogoPreview(data.settings.logoUrl + '?v=' + Date.now())
        } else {
          setLogoPreview('/logo.png?v=' + Date.now())
        }
        if (data.settings.invoiceLogoUrl) {
          setInvoiceLogoPreview(data.settings.invoiceLogoUrl + '?v=' + Date.now())
        } else {
          setInvoiceLogoPreview('/logo.png?v=' + Date.now())
        }
      }
    } catch (error) {
      console.error('Error fetching settings:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const fetchPreferences = async () => {
    try {
      const response = await fetch('/api/users/me/preferences')
      if (response.ok) {
        const data = await response.json()
        setPreferences({
          emailNotifications: data.emailNotifications ?? true,
          smsNotifications: data.smsNotifications ?? false,
        })
      }
    } catch (error) {
      console.error('Error fetching preferences:', error)
    }
  }

  const fetchUserRole = async () => {
    try {
      const response = await fetch('/api/auth/session')
      if (response.ok) {
        const session = await response.json()
        setUserRole(session.user?.role || '')
      }
    } catch (error) {
      console.error('Error fetching user role:', error)
    }
  }

  // Get user role from session or state
  const sessionRole = (session?.user as any)?.role || ''
  const effectiveRole = sessionRole || userRole
  const canEditSettings = ['SUPER_ADMIN', 'ADMIN'].includes(effectiveRole)
  const isSuperAdmin = effectiveRole === 'SUPER_ADMIN'

  const handleSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSavingSettings(true)
    setMessage(null)

    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(settings),
      })

      if (response.ok) {
        setMessage({ type: 'success', text: 'Settings saved successfully' })
      } else {
        const error = await response.json()
        setMessage({ type: 'error', text: error.error || 'Failed to save settings' })
      }
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to save settings' })
    } finally {
      setIsSavingSettings(false)
    }
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      setMessage({ type: 'error', text: 'File must be an image' })
      return
    }

    // Validate file size (max 2MB)
    if (file.size > 2 * 1024 * 1024) {
      setMessage({ type: 'error', text: 'File size must be less than 2MB' })
      return
    }

    setIsUploadingLogo(true)
    setMessage(null)

    try {
      const formData = new FormData()
      formData.append('logo', file)

      const response = await fetch('/api/settings/logo', {
        method: 'POST',
        body: formData,
      })

      if (response.ok) {
        const data = await response.json()
        setSettings({ ...settings, logoUrl: data.logoUrl })
        setLogoPreview(data.logoUrl + '?v=' + Date.now())
        setMessage({ type: 'success', text: 'Logo uploaded successfully' })
      } else {
        const error = await response.json()
        setMessage({ type: 'error', text: error.error || 'Failed to upload logo' })
      }
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to upload logo' })
    } finally {
      setIsUploadingLogo(false)
      // Reset input
      e.target.value = ''
    }
  }

  const handleInvoiceLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      setMessage({ type: 'error', text: 'File must be an image' })
      return
    }

    // Validate file size (max 2MB)
    if (file.size > 2 * 1024 * 1024) {
      setMessage({ type: 'error', text: 'File size must be less than 2MB' })
      return
    }

    setIsUploadingInvoiceLogo(true)
    setMessage(null)

    try {
      const formData = new FormData()
      formData.append('logo', file)

      const response = await fetch('/api/settings/invoice-logo', {
        method: 'POST',
        body: formData,
      })

      if (response.ok) {
        const data = await response.json()
        setSettings({ ...settings, invoiceLogoUrl: data.logoUrl })
        setInvoiceLogoPreview(data.logoUrl + '?v=' + Date.now())
        setMessage({ type: 'success', text: 'Invoice logo uploaded successfully' })
      } else {
        const error = await response.json()
        setMessage({ type: 'error', text: error.error || 'Failed to upload invoice logo' })
      }
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to upload invoice logo' })
    } finally {
      setIsUploadingInvoiceLogo(false)
      // Reset input
      e.target.value = ''
    }
  }

  const handlePreferencesChange = async (key: keyof NotificationPreferences, value: boolean) => {
    const newPreferences = { ...preferences, [key]: value }
    setPreferences(newPreferences)
    setIsSavingPreferences(true)

    try {
      const response = await fetch('/api/users/me/preferences', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(newPreferences),
      })

      if (!response.ok) {
        // Revert on error
        setPreferences(preferences)
        const error = await response.json()
        alert(error.error || 'Failed to update preferences')
      }
    } catch (error: any) {
      // Revert on error
      setPreferences(preferences)
      alert(error.message || 'Failed to update preferences')
    } finally {
      setIsSavingPreferences(false)
    }
  }

  if (isLoading) {
    return <div className="text-center py-8 text-bodyText">Loading settings...</div>
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-3xl font-bold text-headingText">Settings</h1>
        <p className="text-bodyText mt-2">Manage system settings and preferences</p>
      </div>

      {/* Company Settings */}
      <SectionCard title="Company Settings">
        {!canEditSettings && (
          <div className="mb-4 p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg text-yellow-500 text-sm">
            You don&apos;t have permission to edit company settings. Only Administrators can modify these settings.
          </div>
        )}
        <form onSubmit={handleSettingsSubmit} className="space-y-6">
          {message && (
            <div
              className={`p-4 rounded-lg text-sm ${
                message.type === 'success'
                  ? 'bg-green-500/10 border border-green-500/20 text-green-500'
                  : 'bg-red-500/10 border border-red-500/20 text-red-500'
              }`}
            >
              {message.text}
            </div>
          )}

          {/* Logo Upload Section */}
          <div className="mb-6 pb-6 border-b border-borderSoft">
            <label className="block text-sm font-medium text-headingText mb-3">
              Company Logo
            </label>
            <div className="flex items-start gap-6">
              <div className="flex-shrink-0">
                {logoPreview && (
                  <img
                    src={logoPreview}
                    alt="Company Logo"
                    className="w-32 h-20 object-contain border border-borderSoft rounded-lg bg-pageBg p-2"
                    onError={() => setLogoPreview('/logo.png')}
                  />
                )}
              </div>
              <div className="flex-1">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLogoUpload}
                  disabled={!canEditSettings || isUploadingLogo}
                  className="block w-full text-sm text-bodyText file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-sidebarActiveBg file:text-white hover:file:bg-sidebarActiveBg/90 file:cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <p className="text-xs text-sidebarMuted mt-2">
                  Upload a logo image (PNG, JPG, or GIF). Max size: 2MB. Recommended: 200x60px or similar aspect ratio.
                </p>
                {isUploadingLogo && (
                  <p className="text-xs text-sidebarActiveBg mt-2">Uploading logo...</p>
                )}
              </div>
            </div>
          </div>

          {/* Invoice Logo Upload Section */}
          <div className="mb-6 pb-6 border-b border-borderSoft">
            <label className="block text-sm font-medium text-headingText mb-3">
              Invoice Logo
            </label>
            <div className="flex items-start gap-6">
              <div className="flex-shrink-0">
                {invoiceLogoPreview && (
                  <img
                    src={invoiceLogoPreview}
                    alt="Invoice Logo"
                    className="w-32 h-20 object-contain border border-borderSoft rounded-lg bg-pageBg p-2"
                    onError={() => setInvoiceLogoPreview('/logo.png')}
                  />
                )}
              </div>
              <div className="flex-1">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleInvoiceLogoUpload}
                  disabled={!canEditSettings || isUploadingInvoiceLogo}
                  className="block w-full text-sm text-bodyText file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-sidebarActiveBg file:text-white hover:file:bg-sidebarActiveBg/90 file:cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <p className="text-xs text-sidebarMuted mt-2">
                  Upload a logo image that will only appear on invoice PDFs (PNG, JPG, or GIF). Max size: 2MB. Recommended: 200x60px or similar aspect ratio.
                </p>
                {isUploadingInvoiceLogo && (
                  <p className="text-xs text-sidebarActiveBg mt-2">Uploading invoice logo...</p>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-sm font-medium text-headingText mb-2">
                Company Name *
              </label>
              <input
                type="text"
                value={settings.companyName}
                onChange={(e) => setSettings({ ...settings, companyName: e.target.value })}
                disabled={!canEditSettings}
                required
                className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-headingText mb-2">
                Default Currency *
              </label>
              <input
                type="text"
                value={settings.defaultCurrency}
                onChange={(e) =>
                  setSettings({ ...settings, defaultCurrency: e.target.value.toUpperCase() })
                }
                disabled={!canEditSettings}
                required
                maxLength={3}
                className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 disabled:opacity-50 disabled:cursor-not-allowed"
              />
              <p className="text-xs text-sidebarMuted mt-1">e.g., AED, USD, EUR</p>
            </div>

            <div>
              <label className="block text-sm font-medium text-headingText mb-2">
                Timezone *
              </label>
              <select
                value={settings.timezone}
                onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                disabled={!canEditSettings}
                required
                className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <option value="Asia/Dubai">Asia/Dubai (GMT+4)</option>
                <option value="UTC">UTC (GMT+0)</option>
                <option value="America/New_York">America/New_York (GMT-5)</option>
                <option value="Europe/London">Europe/London (GMT+0)</option>
                <option value="Asia/Singapore">Asia/Singapore (GMT+8)</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-headingText mb-2">
                Default Tax Percent *
              </label>
              <input
                type="number"
                value={settings.defaultTaxPercent}
                onChange={(e) =>
                  setSettings({ ...settings, defaultTaxPercent: parseFloat(e.target.value) || 0 })
                }
                disabled={!canEditSettings}
                required
                min={0}
                max={100}
                step={0.1}
                className="w-full px-4 py-2 bg-pageBg border border-borderSoft rounded-lg text-bodyText focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 disabled:opacity-50 disabled:cursor-not-allowed"
              />
              <p className="text-xs text-sidebarMuted mt-1">Percentage (0-100)</p>
            </div>
          </div>

          {canEditSettings && (
            <div className="flex justify-end pt-4 border-t border-borderSoft">
              <button
                type="submit"
                disabled={isSavingSettings}
                className="px-4 py-2 bg-sidebarActiveBg text-white rounded-lg font-medium hover:bg-sidebarActiveBg/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSavingSettings ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          )}
        </form>
      </SectionCard>

      {/* Notification Preferences */}
      <SectionCard title="Notification Preferences">
        <div className="space-y-4">
          <div className="flex items-center justify-between p-4 bg-pageBg border border-borderSoft rounded-lg">
            <div>
              <h3 className="font-medium text-headingText">Email Notifications</h3>
              <p className="text-sm text-sidebarMuted">
                Receive email notifications for important system events
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={preferences.emailNotifications}
                onChange={(e) =>
                  handlePreferencesChange('emailNotifications', e.target.checked)
                }
                disabled={isSavingPreferences}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-borderSoft peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-sidebarActiveBg/20 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-sidebarActiveBg"></div>
            </label>
          </div>

          <div className="flex items-center justify-between p-4 bg-pageBg border border-borderSoft rounded-lg">
            <div>
              <h3 className="font-medium text-headingText">SMS Notifications</h3>
              <p className="text-sm text-sidebarMuted">
                Receive SMS notifications for urgent updates
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={preferences.smsNotifications}
                onChange={(e) => handlePreferencesChange('smsNotifications', e.target.checked)}
                disabled={isSavingPreferences}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-borderSoft peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-sidebarActiveBg/20 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-sidebarActiveBg"></div>
            </label>
          </div>
        </div>
      </SectionCard>

      {/* System Administration */}
      <SectionCard title="System Administration">
        <div className="space-y-4">
          <div className="p-4 bg-pageBg border border-borderSoft rounded-lg">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="font-medium text-headingText mb-1 break-words">Selective Data Deletion</h3>
                <p className="text-sm text-sidebarMuted break-words">
                  Delete specific types of data from the database. For example, delete all sales data (invoices and payments) to reset Total Sales to 0.
                </p>
              </div>
              <div className="flex-shrink-0 w-full sm:w-auto">
              <SelectiveDataDeletion />
              </div>
            </div>
          </div>
          <div className="p-4 bg-pageBg border border-borderSoft rounded-lg">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="font-medium text-headingText mb-1 break-words">Database Management</h3>
                <p className="text-sm text-sidebarMuted break-words">
                  Clear all database data except the super admin user. This action is irreversible.
                </p>
              </div>
              <div className="flex-shrink-0 w-full sm:w-auto">
              <ClearDatabaseButton />
              </div>
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  )
}

