'use client'

import { COMPANY_NAME } from '@/lib/constants/brand'
import { useState, useEffect, useMemo, useCallback } from 'react'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import Link from 'next/link'

// Logo component that fetches from settings
function LogoDisplay() {
  const [logoUrl, setLogoUrl] = useState('/logo.png?v=3')
  
  useEffect(() => {
    // Fetch logo URL from settings
    fetch('/api/settings')
      .then(res => res.json())
      .then(data => {
        if (data.settings?.logoUrl) {
          setLogoUrl(data.settings.logoUrl + '?v=' + Date.now())
        }
      })
      .catch(() => {
        // Keep default logo on error
      })
  }, [])

  return (
    <div className="p-6 border-b border-sidebarMuted/20 flex-shrink-0">
      <div className="flex items-center justify-center">
        <div className="bg-white rounded-xl px-4 py-2 shadow-sm flex items-center justify-center max-w-full">
        <img 
          src={logoUrl}
          alt={`${COMPANY_NAME} Logo`} 
          className="h-14 w-auto object-contain max-w-full"
          style={{ imageRendering: 'auto' }}
          loading="eager"
          onError={(e) => {
            // Fallback to text if logo not found
            const target = e.target as HTMLImageElement
            target.style.display = 'none'
            const parent = target.parentElement
            if (parent && !parent.querySelector('.logo-fallback')) {
              const fallback = document.createElement('div')
              fallback.className = 'logo-fallback'
              fallback.innerHTML = '<h1 class="text-gray-900 text-xl font-bold leading-tight tracking-tight">' + COMPANY_NAME + '</h1>'
              parent.appendChild(fallback)
            }
          }}
        />
        </div>
      </div>
    </div>
  )
}
import {
  LayoutDashboard,
  Calendar,
  Car,
  Users,
  DollarSign,
  UserCog,
  Shield,
  Settings,
  BarChart3,
  Receipt,
  Wallet,
  TrendingUp,
  FileText,
  Building2,
  Calendar as CalendarIcon,
  Wrench,
  ChevronDown,
  ChevronRight,
  PlusCircle,
  List,
  CreditCard,
  TrendingDown,
  User,
  Home,
  BookOpen,
  Handshake,
} from 'lucide-react'

interface MenuSection {
  id: string
  label: string
  icon: any
  items: MenuItem[]
  roles?: string[]
}

interface MenuItem {
  label: string
  path: string
  icon?: any
  roles?: string[]
}

const menuSections: MenuSection[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    items: [
      { label: 'Overview', path: '/dashboard', icon: Home },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SALES_AGENT', 'FINANCE', 'OPERATIONS'],
  },
  {
    id: 'bookings',
    label: 'Bookings',
    icon: Calendar,
    items: [
      { label: 'Bookings Overview', path: '/bookings', icon: List },
      { label: 'New Booking', path: '/bookings/new', icon: PlusCircle },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SALES_AGENT', 'FINANCE', 'OPERATIONS'],
  },
  {
    id: 'vehicles',
    label: 'Vehicle & Fleet',
    icon: Car,
    items: [
      { label: 'Vehicles Overview', path: '/units', icon: List },
      { label: 'Add New Vehicle', path: '/units/new', icon: PlusCircle },
      { label: 'Vehicle Maintenance', path: '/maintenance', icon: Wrench, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'OPERATIONS'] },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SALES_AGENT', 'FINANCE', 'OPERATIONS'],
  },
  {
    id: 'financials',
    label: 'Financials',
    icon: DollarSign,
    items: [
      { label: 'Financial Overview', path: '/financials', icon: DollarSign },
      { label: 'General Ledger', path: '/ledger', icon: BookOpen, roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'FINANCE'] },
      { label: 'Reports', path: '/financials/reports', icon: BarChart3 },
      { label: 'Expenses', path: '/financials/management/expenses', icon: Receipt, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
      { label: 'Recurring Expenses', path: '/financials/management/recurring-expenses', icon: CalendarIcon, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
      { label: 'Salaries', path: '/financials/management/salaries', icon: Wallet, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
      { label: 'Investor Payouts', path: '/financials/management/investor-payouts', icon: CreditCard, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
      { label: 'Partners', path: '/financials/management/partners', icon: Handshake, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
      { label: 'P&L Reports', path: '/financials/management/profit-and-loss', icon: TrendingUp, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
      { label: 'Investor Reports', path: '/financials/management/investor-reports', icon: Building2, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
      { label: 'Fleet Profitability', path: '/financials/management/fleet-profitability', icon: TrendingUp, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SALES_AGENT', 'FINANCE', 'OPERATIONS'],
  },
  {
    id: 'customers',
    label: 'Customer & Clients',
    icon: Users,
    items: [
      { label: 'Customer Profiles', path: '/clients', icon: User },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SALES_AGENT', 'FINANCE', 'OPERATIONS'],
  },
  {
    id: 'investors',
    label: 'Investors',
    icon: Building2,
    items: [
      { label: 'Investor Overview', path: '/investors', icon: List, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'INVESTOR'] },
      { label: 'New Investor', path: '/investors/new', icon: PlusCircle, roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE'] },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'INVESTOR'],
  },
  {
    id: 'users',
    label: 'Users & Roles',
    icon: UserCog,
    items: [
      { label: 'User Profiles', path: '/users', icon: User },
      { label: 'Role Management', path: '/settings/roles', icon: Shield, roles: ['SUPER_ADMIN'] },
      { label: 'Permissions', path: '/settings/permissions', icon: Shield, roles: ['SUPER_ADMIN', 'ADMIN'] },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN'],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    items: [
      { label: 'System Settings', path: '/settings', icon: Settings },
    ],
    roles: ['SUPER_ADMIN', 'ADMIN'],
  },
]

interface SidebarProps {
  isOpen?: boolean
  onClose?: () => void
}

export default function Sidebar({ isOpen = false, onClose }: SidebarProps) {
  const pathname = usePathname()
  const { data: session } = useSession()
  const userRole = (session?.user as any)?.role || 'CUSTOMER'
  
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    new Set(['dashboard', 'bookings']) // Default expanded sections
  )

  // Close sidebar when route changes on mobile
  useEffect(() => {
    if (isOpen && onClose) {
      onClose()
    }
  }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSection = (sectionId: string) => {
    setExpandedSections((prev) => {
      const newSet = new Set(prev)
      if (newSet.has(sectionId)) {
        newSet.delete(sectionId)
      } else {
        newSet.add(sectionId)
      }
      return newSet
    })
  }

  const isItemVisible = useCallback((item: MenuItem): boolean => {
    if (!item.roles) return true
    return item.roles.includes(userRole)
  }, [userRole])

  const isSectionVisible = useCallback((section: MenuSection): boolean => {
    // Check if section has role restrictions
    if (section.roles && !section.roles.includes(userRole)) {
      return false
    }
    // Check if section has any visible items
    return section.items.some(isItemVisible)
  }, [userRole, isItemVisible])

  // Only the most specific matching menu item is active (so /financials is not
  // highlighted together with /financials/management/...).
  const isItemActive = useCallback((path: string): boolean => {
    if (!pathname) return false
    const matches = (p: string) => pathname === p || pathname.startsWith(p + '/')
    if (!matches(path)) return false
    const longer = menuSections.some((section) =>
      section.items.some((item) => item.path.length > path.length && matches(item.path))
    )
    return !longer
  }, [pathname])

  const isSectionActive = useCallback((section: MenuSection): boolean => {
    return section.items.some((item) => isItemActive(item.path))
  }, [isItemActive])

  const filteredSections = useMemo(() => {
    return menuSections.filter(isSectionVisible)
  }, [isSectionVisible])

  // Auto-expand sections that contain active items
  useEffect(() => {
    const activeSections = new Set<string>()
    filteredSections.forEach((section) => {
      if (isSectionActive(section)) {
        activeSections.add(section.id)
      }
    })
    if (activeSections.size > 0) {
      setExpandedSections((prev) => {
        const newSet = new Set(prev)
        activeSections.forEach((id) => newSet.add(id))
        return newSet
      })
    }
  }, [pathname, filteredSections, isSectionActive])

  return (
    <aside
      className={`
        w-64 bg-sidebarBg h-screen flex flex-col fixed left-0 top-0 z-50 shadow-lg overflow-hidden
        transform transition-transform duration-300 ease-in-out
        lg:translate-x-0
        ${isOpen ? 'translate-x-0' : '-translate-x-full'}
      `}
    >
      {/* Logo */}
      <LogoDisplay />

      {/* Navigation Menu */}
      <nav className="flex-1 py-4 overflow-y-auto overflow-x-hidden custom-scrollbar min-h-0">
        <div className="px-3 space-y-1">
          {filteredSections.map((section) => {
            const SectionIcon = section.icon
            const isExpanded = expandedSections.has(section.id)
            const isActive = isSectionActive(section)
            const visibleItems = section.items.filter(isItemVisible)

            if (visibleItems.length === 0) return null

            return (
              <div key={section.id} className="mb-2">
                {/* Section Header */}
                <button
                  onClick={() => toggleSection(section.id)}
                  className={`w-full flex items-center justify-between px-4 py-2.5 text-sm font-semibold transition-all duration-200 rounded-lg group ${
                    isActive
                      ? 'bg-sidebarActiveBg/20 text-sidebarActiveBg'
                      : 'text-sidebarMuted hover:bg-sidebarMuted/10 hover:text-sidebarText'
                  }`}
                >
                  <div className="flex items-center">
                    <SectionIcon className={`w-5 h-5 mr-3 flex-shrink-0 ${
                      isActive ? 'text-sidebarActiveBg' : 'text-sidebarMuted group-hover:text-sidebarText'
                    }`} />
                    <span className="truncate">{section.label}</span>
                  </div>
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 flex-shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 flex-shrink-0" />
                  )}
                </button>

                {/* Section Items */}
                {isExpanded && (
                  <div className="mt-1 ml-4 space-y-0.5 border-l-2 border-sidebarMuted/20 pl-3">
                    {visibleItems.map((item) => {
                      const ItemIcon = item.icon || List
                      const active = isItemActive(item.path)

                      return (
                        <Link
                          key={item.path}
                          href={item.path}
                          onClick={() => {
                            // Close sidebar on mobile when clicking a link
                            if (onClose && window.innerWidth < 1024) {
                              onClose()
                            }
                          }}
                          className={`flex items-center px-3 py-2 text-sm font-medium transition-all duration-200 rounded-lg group ${
                            active
                              ? 'bg-sidebarActiveBg text-white shadow-md'
                              : 'text-sidebarMuted hover:bg-sidebarMuted/10 hover:text-sidebarText'
                          }`}
                        >
                          <ItemIcon className={`w-4 h-4 mr-2 flex-shrink-0 ${
                            active ? 'text-white' : 'text-sidebarMuted group-hover:text-sidebarText'
                          }`} />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </nav>

    </aside>
  )
}
