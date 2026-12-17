import type { ReactNode } from 'react';
import { paginationCopy } from '#copy/en/pagination';
import '#styles/controls/pagination.css';

export function Pagination({
  label,
  status,
  previous,
  next,
  trailing,
}: {
  label: string;
  status: string;
  previous?: () => void;
  next?: () => void;
  trailing?: ReactNode;
}) {
  return (
    <nav className="ui-pagination" aria-label={label}>
      <div className="ui-pagination-controls">
        <button className="ui-control" type="button" disabled={!previous} onClick={previous}>
          {paginationCopy.previous}
        </button>
        <span aria-live="polite">{status}</span>
        <button className="ui-control" type="button" disabled={!next} onClick={next}>
          {paginationCopy.next}
        </button>
      </div>
      {trailing && <div className="ui-pagination-trailing">{trailing}</div>}
    </nav>
  );
}
