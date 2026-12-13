import { useState } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import { formatVnd } from '../../shared/utils/format.js';
import type { SalesFigures } from './revenueApi.js';

export interface BreakdownRow extends SalesFigures {
  key: string;
  label: string;
}

/** The figures of one UC14 breakdown as a table. */
export function RevenueBreakdown({
  title,
  labelHeading,
  rows,
  pageSize,
}: {
  title: string;
  labelHeading: string;
  rows: BreakdownRow[];
  /** When set, the table shows this many rows at a time with page controls. */
  pageSize?: number;
}) {
  const [page, setPage] = useState(1);
  // A new report (another range or filter) starts again from the first page.
  const [seenRows, setSeenRows] = useState(rows);
  if (seenRows !== rows) {
    setSeenRows(rows);
    setPage(1);
  }
  const totalPages = pageSize ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  const currentPage = Math.min(page, totalPages);
  const visibleRows = pageSize
    ? rows.slice((currentPage - 1) * pageSize, currentPage * pageSize)
    : rows;

  return (
    <section className="revenue-panel">
      <h2>{title}</h2>
      <div className="revenue-table-scroll">
        <table className="revenue-table">
          <thead>
            <tr>
              <th scope="col">{labelHeading}</th>
              <th scope="col" className="is-number">
                Số vé
              </th>
              <th scope="col" className="is-number">
                Doanh thu
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td className="is-number">{row.tickets}</td>
                <td className="is-number">{formatVnd(row.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {totalPages > 1 && (
        <div className="revenue-pagination">
          <Button
            type="button"
            variant="outline"
            disabled={currentPage <= 1}
            onClick={() => setPage(currentPage - 1)}
          >
            Trang trước
          </Button>
          <p className="revenue-pagination-info">
            Trang {currentPage} / {totalPages}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={currentPage >= totalPages}
            onClick={() => setPage(currentPage + 1)}
          >
            Trang sau
          </Button>
        </div>
      )}
    </section>
  );
}
