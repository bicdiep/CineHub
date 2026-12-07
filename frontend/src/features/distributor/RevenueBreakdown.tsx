import { formatVnd } from '../../shared/utils/format.js';
import type { SalesFigures } from './revenueApi.js';

export interface BreakdownRow extends SalesFigures {
  key: string;
  label: string;
}

/** Length of a bar as a percentage of the largest revenue in the same table. */
function share(revenue: string, max: bigint): number {
  return max === 0n ? 0 : Number((BigInt(revenue) * 1000n) / max) / 10;
}

/** One breakdown of UC14 step 5: a table whose revenue column doubles as a bar chart. */
export function RevenueBreakdown({
  title,
  labelHeading,
  rows,
}: {
  title: string;
  labelHeading: string;
  rows: BreakdownRow[];
}) {
  const max = rows.reduce(
    (top, row) => (BigInt(row.revenue) > top ? BigInt(row.revenue) : top),
    0n,
  );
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
                <th scope="row">
                  {row.label}
                  <span className="revenue-bar" aria-hidden="true">
                    <span style={{ width: `${share(row.revenue, max)}%` }} />
                  </span>
                </th>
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
