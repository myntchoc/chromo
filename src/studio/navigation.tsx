import type { AnchorHTMLAttributes } from "react";

export type Navigate = (path: string, replace?: boolean) => void;

export function StudioLink({ to, navigate, onClick, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  to: string;
  navigate: Navigate;
}) {
  return <a {...props} href={to} onClick={(event) => {
    onClick?.(event);
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    navigate(to);
  }} />;
}
