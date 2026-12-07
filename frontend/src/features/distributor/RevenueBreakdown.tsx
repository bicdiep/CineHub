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
}: {
  title: string;
  labelHeading: string;
  rows: BreakdownRow[];
}) {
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
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td className="is-number">{row.tickets}</td>
                <td className="is-number">{formatVnd(row.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
