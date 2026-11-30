import { ReactNode } from 'react'

interface TableProps {
  headers: (string | ReactNode)[]
  children: ReactNode
  /** Tighter cell padding for wide tables (opt-in) */
  compact?: boolean
  /** Keep the last column (Actions) visible while the table scrolls sideways (opt-in) */
  stickyLastColumn?: boolean
  /** Keep the first column (name) visible while the table scrolls sideways (opt-in) */
  stickyFirstColumn?: boolean
}

export default function Table({ headers, children, compact, stickyLastColumn, stickyFirstColumn }: TableProps) {
  // Safety check - ensure headers is always an array
  const safeHeaders = Array.isArray(headers) ? headers : []
  
  return (
    <div className="overflow-x-auto rounded-lg border border-borderSoft">
      <table
        className={[
          'w-full',
          compact ? '[&_th]:px-3 [&_td]:px-3' : '',
          stickyLastColumn
            ? '[&_th:last-child]:sticky [&_th:last-child]:right-0 [&_th:last-child]:bg-pageBg [&_td:last-child]:sticky [&_td:last-child]:right-0 [&_td:last-child]:bg-cardBg [&_td:last-child]:shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.15)]'
            : '',
          stickyFirstColumn
            ? '[&_th:first-child]:sticky [&_th:first-child]:left-0 [&_th:first-child]:z-10 [&_th:first-child]:bg-pageBg [&_td:first-child]:sticky [&_td:first-child]:left-0 [&_td:first-child]:z-10 [&_td:first-child]:bg-cardBg [&_td:first-child]:shadow-[6px_0_6px_-6px_rgba(0,0,0,0.15)]'
            : '',
        ].join(' ')}
      >
        <thead className="bg-pageBg">
          <tr>
            {safeHeaders.map((header, index) => {
              // Check if header is a checkbox (ReactNode)
              const isCheckbox = typeof header !== 'string' && header !== null
              return (
                <th
                  key={index}
                  className={`py-4 px-6 text-xs font-semibold text-headingText uppercase tracking-wider ${
                    isCheckbox ? 'w-12 text-center' : 'text-left'
                  }`}
                >
                  {header || ''}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody className="bg-cardBg divide-y divide-borderSoft">{children}</tbody>
      </table>
    </div>
  )
}

interface TableRowProps {
  children: ReactNode
  onClick?: () => void
}

export function TableRow({ children, onClick }: TableRowProps) {
  return (
    <tr
      className={`hover:bg-pageBg/50 transition-colors ${
        onClick ? 'cursor-pointer' : ''
      }`}
      onClick={onClick}
    >
      {children}
    </tr>
  )
}

interface TableCellProps {
  children: ReactNode
  className?: string
  colSpan?: number
}

export function TableCell({ children, className = '', colSpan }: TableCellProps) {
  return (
    <td className={`py-4 px-6 text-sm text-bodyText ${className}`} colSpan={colSpan}>
      {children}
    </td>
  )
}

