import { LoadingSpinner } from "@quieter/app/components/loading-spinner";
import { cn } from "@quieter/ui/cn";

export const LoadingState = ({
  className,
  label,
}: {
  className?: string;
  label: string;
}) => (
  <output
    aria-label={label}
    aria-live="polite"
    className={cn("grid min-h-0 flex-1 place-items-center", className)}
  >
    <LoadingSpinner />
    <span className="sr-only">{label}</span>
  </output>
);

export const LoadingPage = () => (
  <LoadingState className="min-h-dvh" label="Loading" />
);

/**
 * Matches a pending `AuthLayout` before it mounts. It lives here because route
 * placeholders load with every page, and `AuthLayout` brings the shader along.
 */
export const AuthPendingPage = () => (
  <main className="dark flex min-h-dvh w-full bg-canvas">
    <LoadingState label="Loading" />
  </main>
);
