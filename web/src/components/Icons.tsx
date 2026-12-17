import type { ReactNode } from "react";

type Name = "today" | "team" | "notes" | "money" | "plus" | "search" | "chevron" | "back" | "calendar" | "phone" | "mail" | "lock" | "check" | "more" | "close";

const paths: Record<Name, ReactNode> = {
  today: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16" /></>,
  team: <><circle cx="9" cy="9" r="3" /><circle cx="16" cy="10" r="2.4" /><path d="M3.5 19c.6-2.6 2.8-4 5.5-4s4.9 1.4 5.5 4M14 15.2c1.6-.3 3.2.3 4.2 1.8" /></>,
  notes: <><path d="M7 3.5h7l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 20V5A1.5 1.5 0 0 1 7 3.5z" /><path d="M14 3.5V8h4.5M8 12h8M8 16h6" /></>,
  money: <><path d="M4 8.5h16v9H4z" /><path d="M4 11.5h16" /><circle cx="12" cy="14.5" r="1.4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="11" cy="11" r="6" /><path d="M16 16l4 4" /></>,
  chevron: <path d="M9 6l6 6-6 6" />,
  back: <path d="M15 5l-7 7 7 7" />,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16" /></>,
  phone: <path d="M8 4.5h2.2l1.2 3-1.6 1a11 11 0 0 0 5 5l1-1.6 3 1.2V17a1.5 1.5 0 0 1-1.6 1.5A13.5 13.5 0 0 1 6.5 6.1 1.5 1.5 0 0 1 8 4.5z" />,
  mail: <><rect x="3.5" y="6" width="17" height="12" rx="2" /><path d="M4 7l8 6 8-6" /></>,
  lock: <><rect x="6" y="10" width="12" height="9" rx="2" /><path d="M8.5 10V8a3.5 3.5 0 0 1 7 0v2" /></>,
  check: <path d="M5 12.5l4.2 4.2L19 7.5" />,
  more: <><circle cx="6" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18" cy="12" r="1.2" fill="currentColor" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
};

export function Icon({ name, size = 24 }: { name: Name; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}
