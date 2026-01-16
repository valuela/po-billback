"use client";

import * as React from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";

import { FileUp, Search, RefreshCw } from "lucide-react";

type InvoiceStatus = "Processing" | "Matched" | "Needs Review" | "Failed";

type InvoiceRow = {
    id: string;
    vendor: string;
    invoiceNumber: string;
    total: number;
    date: string; // ISO date string
    status: InvoiceStatus;
};

const MOCK_INVOICES: InvoiceRow[] = [
    {
        id: "inv_001",
        vendor: "Home Depot",
        invoiceNumber: "HD-102938",
        total: 18234,
        date: "2026-01-14",
        status: "Needs Review",
    },
    {
        id: "inv_002",
        vendor: "Amazon Business",
        invoiceNumber: "AMZ-55219",
        total: 4899,
        date: "2026-01-13",
        status: "Matched",
    },
    {
        id: "inv_003",
        vendor: "Grainger",
        invoiceNumber: "GR-77190",
        total: 12950,
        date: "2026-01-12",
        status: "Processing",
    },
    {
        id: "inv_004",
        vendor: "Walmart",
        invoiceNumber: "WM-88312",
        total: 2199,
        date: "2026-01-10",
        status: "Failed",
    },
];

function formatMoneyPHP(value: number) {
    // placeholder formatting; replace later with your utility
    const fixed = (value / 100).toFixed(2);
    return `₱${Number(fixed).toLocaleString()}`;
}

function statusBadge(status: InvoiceStatus) {
    switch (status) {
        case "Matched":
            return <Badge className="rounded-full">Matched</Badge>;
        case "Needs Review":
            return (
                <Badge variant="secondary" className="rounded-full">
                    Needs review
                </Badge>
            );
        case "Processing":
            return (
                <Badge variant="outline" className="rounded-full">
                    Processing
                </Badge>
            );
        case "Failed":
            return (
                <Badge variant="destructive" className="rounded-full">
                    Failed
                </Badge>
            );
        default:
            return null;
    }
}

export default function InvoicesPage() {
    const [query, setQuery] = React.useState("");
    const [status, setStatus] = React.useState<InvoiceStatus | "all">("all");

    const rows = React.useMemo(() => {
        const q = query.trim().toLowerCase();

        return MOCK_INVOICES.filter((r) => {
            const matchesQuery =
                q.length === 0 ||
                r.vendor.toLowerCase().includes(q) ||
                r.invoiceNumber.toLowerCase().includes(q);

            const matchesStatus = status === "all" ? true : r.status === status;
            return matchesQuery && matchesStatus;
        });
    }, [query, status]);

    const totals = React.useMemo(() => {
        const total = MOCK_INVOICES.length;
        const matched = MOCK_INVOICES.filter((r) => r.status === "Matched").length;
        const needsReview = MOCK_INVOICES.filter((r) => r.status === "Needs Review").length;
        const processing = MOCK_INVOICES.filter((r) => r.status === "Processing").length;

        return { total, matched, needsReview, processing };
    }, []);

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-xl font-semibold">Invoices</h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Track invoice ingestion, matching status, and review items.
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <Button asChild variant="outline" className="gap-2">
                        <Link href="/invoice-ingestion">
                            <FileUp className="h-4 w-4" />
                            Upload invoice
                        </Link>
                    </Button>

                    <Button
                        variant="outline"
                        size="icon"
                        aria-label="Refresh"
                        onClick={() => {
                            // placeholder: hook this to refetch later
                            // eslint-disable-next-line no-console
                            console.log("refresh");
                        }}
                    >
                        <RefreshCw className="h-4 w-4" />
                    </Button>
                </div>
            </div>

            {/* Quick stats */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Card className="rounded-2xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">
                            Total invoices
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-semibold">{totals.total}</div>
                    </CardContent>
                </Card>

                <Card className="rounded-2xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">
                            Matched
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-semibold">{totals.matched}</div>
                    </CardContent>
                </Card>

                <Card className="rounded-2xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">
                            Needs review
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-semibold">{totals.needsReview}</div>
                    </CardContent>
                </Card>

                <Card className="rounded-2xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">
                            Processing
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-semibold">{totals.processing}</div>
                    </CardContent>
                </Card>
            </div>

            {/* Filters */}
            <Card className="rounded-2xl">
                <CardContent className="p-4 sm:p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="relative w-full sm:max-w-md">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search vendor or invoice number…"
                                className="h-10 pl-9"
                            />
                        </div>

                        <div className="flex items-center gap-2">
                            <Select
                                value={status}
                                onValueChange={(v) => setStatus(v as InvoiceStatus | "all")}
                            >
                                <SelectTrigger className="h-10 w-[180px] rounded-xl">
                                    <SelectValue placeholder="Status" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All statuses</SelectItem>
                                    <SelectItem value="Processing">Processing</SelectItem>
                                    <SelectItem value="Matched">Matched</SelectItem>
                                    <SelectItem value="Needs Review">Needs Review</SelectItem>
                                    <SelectItem value="Failed">Failed</SelectItem>
                                </SelectContent>
                            </Select>

                            <Button
                                variant="ghost"
                                className="h-10 rounded-xl"
                                onClick={() => {
                                    setQuery("");
                                    setStatus("all");
                                }}
                            >
                                Reset
                            </Button>
                        </div>
                    </div>

                    <Separator className="my-4" />

                    {/* Table */}
                    <div className="overflow-hidden rounded-xl border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="w-[240px]">Vendor</TableHead>
                                    <TableHead>Invoice #</TableHead>
                                    <TableHead>Date</TableHead>
                                    <TableHead className="text-right">Total</TableHead>
                                    <TableHead className="text-right">Status</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {rows.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={5} className="py-10 text-center">
                                            <div className="text-sm font-medium">No invoices found</div>
                                            <div className="mt-1 text-xs text-muted-foreground">
                                                Try a different search or status filter.
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    rows.map((r) => (
                                        <TableRow key={r.id} className="cursor-pointer hover:bg-muted/40">
                                            <TableCell className="font-medium">{r.vendor}</TableCell>
                                            <TableCell className="text-muted-foreground">
                                                {r.invoiceNumber}
                                            </TableCell>
                                            <TableCell className="text-muted-foreground">{r.date}</TableCell>
                                            <TableCell className="text-right">{formatMoneyPHP(r.total)}</TableCell>
                                            <TableCell className="text-right">{statusBadge(r.status)}</TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                        <span>
                            Showing <span className="font-medium text-foreground">{rows.length}</span> of{" "}
                            <span className="font-medium text-foreground">{MOCK_INVOICES.length}</span>
                        </span>
                        <span className="hidden sm:inline">Pagination coming next ✅</span>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
