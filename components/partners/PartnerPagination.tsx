'use client'

export interface PaginationInfo {
  page: number
  limit: number
  total: number
  pages: number
}

/** Same "Showing X to Y of N  ←  Page X of Y  →" footer the other CRM lists use. */
export default function PartnerPagination({
  pagination,
  noun,
  onPage,
}: {
  pagination: PaginationInfo
  noun: string
  onPage: (page: number) => void
}) {
  if (pagination.pages <= 1) return null
  return (
    <div className="flex items-center justify-between mt-4 pt-4 border-t border-borderSoft">
      <div className="text-sm text-bodyText">
        Showing {(pagination.page - 1) * pagination.limit + 1} to{' '}
        {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} {noun}
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onPage(pagination.page - 1)}
          disabled={pagination.page === 1}
          aria-label="Previous page"
          className="p-2 bg-pageBg border border-borderSoft rounded-lg hover:bg-borderSoft transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          ←
        </button>
        <span className="text-sm text-bodyText px-2">
          Page {pagination.page} of {pagination.pages}
        </span>
        <button
          onClick={() => onPage(pagination.page + 1)}
          disabled={pagination.page === pagination.pages}
          aria-label="Next page"
          className="p-2 bg-pageBg border border-borderSoft rounded-lg hover:bg-borderSoft transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          →
        </button>
      </div>
    </div>
  )
}
