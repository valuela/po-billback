export type NavItem = {
  href: string;
  label: string;
  icon: "overview" | "ingestion" | "invoices" | "settings";
  badge?: string;
};

export type NavSection = {
  title: string;
  items: NavItem[];
};

export const DASHBOARD_NAV: NavSection[] = [
  {
    title: "Workspace",
    items: [
      { href: "/dashboard", label: "Overview", icon: "overview" },
      {
        href: "/invoice-ingestion",
        label: "Invoice Ingestion",
        icon: "ingestion",
        badge: "New",
      },
      { href: "/invoices", label: "Invoices", icon: "invoices" },
    ],
  },
  {
    title: "Admin",
    items: [{ href: "/settings", label: "Settings", icon: "settings" }],
  },
];
