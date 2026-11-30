'use client'

import { useEffect, useState } from 'react'
import { signIn } from 'next-auth/react'
import { COMPANY_NAME } from '@/lib/constants/brand'
import { useRouter } from 'next/navigation'
import { AlertCircle } from 'lucide-react'

export default function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Messages for being sent back to the login page by the access rules
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('error')
    if (code === 'denied') setError('This account type cannot sign in to the system. Please contact an administrator.')
    else if (code === 'inactive') setError('Account is inactive. Please contact an administrator.')
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
      })

      if (result?.error) {
        setError(result.error)
        setLoading(false)
      } else if (result?.ok) {
        router.push('/dashboard')
        router.refresh()
      }
    } catch (err: any) {
      setError(err.message || 'An error occurred during login')
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-pageBg flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Logo Section */}
        <div className="text-center mb-8">
          {/* Company logo on a white card (the logo file has a white background) */}
          <div className="inline-flex items-center justify-center bg-white rounded-2xl px-6 py-4 mb-5 shadow-card border border-borderSoft max-w-full">
            <img
              src="/logo.png"
              alt={`${COMPANY_NAME} logo`}
              className="block h-auto w-[200px] sm:w-[260px] max-w-full object-contain"
              loading="eager"
            />
          </div>
          <h1 className="text-xl sm:text-3xl font-bold text-headingText mb-2 break-words">{COMPANY_NAME}</h1>
        </div>

        {/* Login Card */}
        <div className="bg-cardBg rounded-card shadow-card border border-borderSoft p-8">
          <h2 className="text-2xl font-semibold text-headingText mb-2">Welcome Back</h2>
          <p className="text-bodyText mb-6">Sign in to your account</p>

          {/* Error Display */}
          {error && (
            <div className="mb-4 p-3 bg-danger/10 border border-danger/20 rounded-lg flex items-center gap-2 text-danger text-sm">
              <AlertCircle className="w-4 h-4" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-headingText mb-2">
                Email Address
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
                className="w-full px-4 py-3 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                placeholder="Enter your email"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-headingText mb-2">
                Password
              </label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
                className="w-full px-4 py-3 bg-pageBg border border-borderSoft rounded-lg text-bodyText placeholder-sidebarMuted focus:outline-none focus:ring-2 focus:ring-sidebarActiveBg/20 focus:border-sidebarActiveBg/50 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                placeholder="Enter your password"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-sidebarActiveBg hover:bg-sidebarActiveBg/90 text-white font-semibold py-3 px-4 rounded-lg transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
            >
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        </div>

        <p className="text-center text-sm text-bodyText mt-6">
          Don&apos;t have an account?{' '}
          <span className="text-sidebarActiveBg font-medium">Contact Administrator</span>
        </p>
      </div>
    </div>
  )
}

