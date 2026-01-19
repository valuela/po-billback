"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

import { createClient } from "@/utils/supabase/client";

type RecentInvoice = {
    id: string;
    file_name: string | null;
    vendor: string | null;
    invoice_number: string | null;
    po_number: string | null;
    total_amount: number | null;
    status: string | null;
    created_at: string | null;
};

function truncateFilename(name: string, max = 44) {
    if (!name) return "";
    if (name.length <= max) return name;
    return name.slice(0, Math.max(0, max - 1)) + "…";
}

export default function RecentInvoices({
    limit = 8,
    title = "Recent invoices",
    subtitle = "Latest processed invoices saved to the database.",
}: {
    limit?: number;
    title?: string;
    subtitle?: string;
}) {
    const [recent, setRecent] = React.useState<RecentInvoice[]>([]);
    const [loading, setLoading] = React.useState(false);

    const fetchRecent = React.useCallback(async () => {
        setLoading(true);
        try {
            const supabase = createClient();

            const { data, error } = await supabase
                .from("ingested_invoices")
                .select(
                    "id,file_name,vendor,invoice_number,po_number,total_amount,status,created_at"
                )
                .order("created_at", { ascending: false })
                .limit(limit);

            if (error) throw error;
            setRecent((data ?? []) as RecentInvoice[]);
        } catch {
            // keep quiet
        } finally {
            setLoading(false);
        }
    }, [limit]);

    React.useEffect(() => {
        void fetchRecent();
    }, [fetchRecent]);

    return (
        <Card className="p-4">
            <div className="flex items-center justify-between">
                <div>
                    <p className="text-sm font-semibold">{title}</p>
                    <p className="text-xs text-muted-foreground">{subtitle}</p>
                </div>

                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void fetchRecent()}
                    disabled={loading}
                >
                    {loading ? (
                        <span className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Refreshing
                        </span>
                    ) : (
                        "Refresh"
                    )}
                </Button>
            </div>

            <div className="mt-3 space-y-2">
                {recent.length === 0 ? (
                    <div className="rounded-lg border bg-background p-3 text-xs text-muted-foreground">
                        No recent invoices yet.
                    </div>
                ) : (
                    recent.map((x) => (
                        <div key={x.id} className="rounded-lg border bg-background p-3">
                            <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                    <div className="truncate text-sm font-semibold">
                                        {x.vendor ?? "Unknown Vendor"}
                                    </div>

                                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                        <span>
                                            Invoice#: <span className="font-medium text-foreground">{x.invoice_number ?? "-"}</span>
                                        </span>
                                        <span>
                                            PO#: <span className="font-medium text-foreground">{x.po_number ?? "-"}</span>
                                        </span>
                                        <span>
                                            Total:{" "}
                                            <span className="font-medium text-foreground tabular-nums">
                                                {typeof x.total_amount === "number"
                                                    ? x.total_amount.toLocaleString("en-US", {
                                                        style: "currency",
                                                        currency: "USD",
                                                    })
                                                    : "-"}
                                            </span>
                                        </span>
                                    </div>

                                    <div
                                        className="mt-1 truncate text-[10px] text-muted-foreground"
                                        title={x.file_name ?? ""}
                                    >
                                        {x.file_name ? truncateFilename(x.file_name, 44) : ""}
                                    </div>
                                </div>

                                <Badge variant="secondary" className="shrink-0">
                                    {x.status ?? "Saved"}
                                </Badge>
                            </div>
                        </div>
                    ))
                )}
            </div>
        </Card>
    );
}
