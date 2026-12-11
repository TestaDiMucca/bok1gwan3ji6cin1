import { ClipLoader } from 'react-spinners';
import '#styles/controls/loading-status.css';

export function LoadingStatus({ children }: { children: string }) {
  return (
    <span className="loading-status" role="status">
      <ClipLoader size={16} color="currentColor" speedMultiplier={0.8} />
      <span>{children}</span>
    </span>
  );
}
