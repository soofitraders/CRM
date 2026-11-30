'use client'

import { useState, useRef, useEffect } from 'react'
import { Download, FileText, FileSpreadsheet, File, ChevronDown } from 'lucide-react'

/**
 * Red "Export" button with a CSV / Excel / PDF menu, same look as the other pages.
 * `urlFor(format)` returns the download address; errors show next to the button (no pop-up).
 */
export default function UrlExportMenu({ urlFor }: { urlFor: (format: 'csv' | 'excel' | 'pdf') => string }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const run = async (format: 'csv' | 'excel' | 'pdf') => {
    setOpen(false); setBusy(true); setError(null)
    try {
      const res = await fetch(urlFor(format))
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Export failed (${res.status})`)
      const blob = await res.blob()
      if (blob.size === 0) throw new Error('The exported file is empty')
      const disposition = res.headers.get('content-disposition') || ''
      const match = disposition.match(/filename="?([^";]+)"?/i)
      const filename = match ? match[1] : `export.${format === 'excel' ? 'xlsx' : format}`
      const href = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = href; a.download = filename
      document.body.appendChild(a); a.click(); document.body.removeChild(a)
      window.URL.revokeObjectURL(href)
    } catch (e: any) {
      setError(e.message || 'Export failed')
    } finally {
      setBusy(false)
    }
  }

  const item = 'w-full flex items-center gap-2 px-4 py-2 text-sm text-bodyText hover:bg-borderSoft transition-colors'
  return (
    <div className="flex items-center gap-2" ref={ref}>
      {error && <span className="text-red-600 text-xs">{error}</span>}
      <div className="relative">
        <button type="button" disabled={busy} onClick={() => setOpen(!open)}
          className="flex items-center gap-2 px-4 py-2 bg-sidebarActiveBg text-white rounded-lg hover:bg-sidebarActiveBg/90 disabled:opacity-50 transition-colors text-sm">
          <Download className="w-4 h-4" /><span>{busy ? 'Exporting...' : 'Export'}</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && (
          <div className="absolute right-0 mt-2 w-44 bg-pageBg border border-borderSoft rounded-lg shadow-lg z-50 py-1">
            <button type="button" className={item} onClick={() => run('csv')}><FileText className="w-4 h-4" />Export CSV</button>
            <button type="button" className={item} onClick={() => run('excel')}><FileSpreadsheet className="w-4 h-4" />Export Excel</button>
            <button type="button" className={item} onClick={() => run('pdf')}><File className="w-4 h-4" />Export PDF</button>
          </div>
        )}
      </div>
    </div>
  )
}
