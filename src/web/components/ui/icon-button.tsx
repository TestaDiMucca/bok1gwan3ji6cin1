import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode }
>(function IconButton({ label, icon, className = '', ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={`management-icon-button ${className}`}
      aria-label={label}
      title={label}
      {...props}
    >
      {icon}
    </button>
  );
});
