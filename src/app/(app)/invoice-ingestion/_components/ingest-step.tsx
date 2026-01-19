"use client";

import * as React from "react";
import {
    UploadCloud,
    FileText,
    Loader2,
    CheckCircle2,
    XCircle,
    ArrowRight,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

import { createClient } from "@/utils/supabase/client";

import RecentInvoices from "./recent-invoices";


import type {
    UploadFile,
    ExtractResult,
    ApiExtractResult,
    MatchStatus,
} from "../_components/types";

type Row = ExtractResult & {
    processingStage?: "Uploading" | "Extracting" | "Matching" | "Saving" | "Done";
    processingProgress?: number; // 0..100
};

function truncateFilename(name: string, max = 32) {
    if (!name) return "";
    if (name.length <= max) return name;
    return name.slice(0, Math.max(0, max - 1)) + "…";
}

function isPdf(file: File) {
    return (
        file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
    );
}

function badgeVariantForStatus(
    status: MatchStatus
): "default" | "secondary" | "destructive" | "outline" {
    if (status === "Matched") return "default";
    if (status === "Needs Review") return "secondary";
    if (status === "No Match") return "outline";
    if (status === "Failed") return "destructive";
    return "secondary";
}

function labelForStatus(status: MatchStatus) {
    return status;
}

function fileKey(f: File) {
    return `${f.name}::${f.size}`;
}

export default function IngestStep({ onContinue }: { onContinue: () => void }) {
    const [uploads, setUploads] = React.useState<UploadFile[]>([]);
    const [results, setResults] = React.useState<Row[]>([]);
    const [isBusy, setIsBusy] = React.useState(false);
    const [dragActive, setDragActive] = React.useState(false);
    const [infoMsg, setInfoMsg] = React.useState<string | null>(null);

    const isBusyRef = React.useRef(false);
    const pendingRef = React.useRef<UploadFile[]>([]);
    const uploadsRef = React.useRef<UploadFile[]>([]);
    const inputRef = React.useRef<HTMLInputElement | null>(null);

    React.useEffect(() => {
        uploadsRef.current = uploads;
    }, [uploads]);

    function updateResultByUploadId(uploadId: string, patch: Partial<Row>) {
        setResults((prev) =>
            prev.map((r) => (r.uploadId === uploadId ? { ...r, ...patch } : r))
        );
    }

    function openPicker() {
        inputRef.current?.click();
    }

    function addFiles(fileList: FileList | File[]) {
        setInfoMsg(null);

        const arr = Array.from(fileList);
        const pdfs = arr.filter(isPdf);
        if (pdfs.length === 0) return;

        // Detect duplicates in the current session (same filename + size)
        const existing = new Set(uploadsRef.current.map((u) => fileKey(u.file)));
        const uniqueFiles: File[] = [];
        const duplicates: File[] = [];

        for (const f of pdfs) {
            const k = fileKey(f);
            if (existing.has(k)) duplicates.push(f);
            else uniqueFiles.push(f);
        }

        if (duplicates.length > 0) {
            setInfoMsg(
                `Skipped ${duplicates.length} duplicate file${duplicates.length > 1 ? "s" : ""
                }.`
            );
        }

        if (uniqueFiles.length === 0) return;

        const newUploads = uniqueFiles.map((file): UploadFile => ({
            id: crypto.randomUUID(),
            file,
            status: "uploading",
            progress: 0,
        }));

        setUploads((prev) => [...newUploads, ...prev]);

        // enqueue only NEW unique uploads
        pendingRef.current.push(...newUploads);
        void kickProcess();

        // placeholders for immediate UI
        const placeholders = newUploads.map((u): Row => ({
            id: crypto.randomUUID(),
            uploadId: u.id,
            fileName: u.file.name,
            status: "Processing",
            vendor: "Uploading…",
            invoiceNumber: "—",
            poNumber: "—",
            totalAmount: null,
            itemsCount: 0,
            confidence: null,
            notes: null,
            storagePath: null,

            processingStage: "Uploading",
            processingProgress: 10,
        }));

        setResults((prev) => [...placeholders, ...prev]);
    }

    async function uploadAllToStorageImmediate(currentUploads: UploadFile[]) {
        const supabase = createClient();

        const tasks = currentUploads.map(async (u) => {
            const safeName = u.file.name.replace(/[^\w.\-() ]+/g, "_");
            const storagePath = `invoice-ingestion/${crypto.randomUUID()}_${safeName}`;

            const { error } = await supabase.storage
                .from("invoices")
                .upload(storagePath, u.file, {
                    contentType: u.file.type || "application/pdf",
                    upsert: false,
                });

            if (error) throw new Error(error.message);
            return { uploadId: u.id, storagePath };
        });

        const settled = await Promise.allSettled(tasks);

        settled.forEach((s, i) => {
            const uploadId = currentUploads[i].id;

            if (s.status === "fulfilled") {
                updateResultByUploadId(uploadId, {
                    storagePath: s.value.storagePath,
                    vendor: "Uploaded ✓",
                    processingStage: "Extracting",
                    processingProgress: 25,
                });

                setUploads((prev) =>
                    prev.map((x) => (x.id === uploadId ? { ...x, status: "done" } : x))
                );
            } else {
                updateResultByUploadId(uploadId, {
                    status: "Failed",
                    vendor: "Upload failed",
                    notes: s.reason instanceof Error ? s.reason.message : "Upload failed",
                    processingStage: "Done",
                    processingProgress: 100,
                });

                setUploads((prev) =>
                    prev.map((x) => (x.id === uploadId ? { ...x, status: "done" } : x))
                );
            }
        });

        // return only successful uploads
        const ok = settled
            .map((s, i) => ({ s, u: currentUploads[i] }))
            .filter((x) => x.s.status === "fulfilled")
            .map((x) => ({
                uploadId: x.u.id,
                fileName: x.u.file.name,
                storagePath: (
                    x.s as PromiseFulfilledResult<{ uploadId: string; storagePath: string }>
                ).value.storagePath,
            }));

        return ok;
    }

    async function processExtractMatchQueue(
        items: { uploadId: string; fileName: string; storagePath: string }[],
        concurrency = 2
    ) {
        let idx = 0;

        async function runOne(x: {
            uploadId: string;
            fileName: string;
            storagePath: string;
        }) {
            updateResultByUploadId(x.uploadId, {
                status: "Processing",
                vendor: "Extracting…",
                invoiceNumber: "—",
                poNumber: "—",
                totalAmount: null,
                itemsCount: 0,
                confidence: null,
                notes: null,
                processingStage: "Extracting",
                processingProgress: 35,
            });

            updateResultByUploadId(x.uploadId, {
                processingStage: "Matching",
                processingProgress: 70,
                vendor: "Matching…",
            });

            const res = await fetch("/api/invoice-extract-match", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    fileName: x.fileName,
                    storagePath: x.storagePath,
                }),
            });

            const json = (await res.json()) as
                | { ok: true; result: ApiExtractResult }
                | { ok?: false; error?: string };

            if (!res.ok || !("ok" in json) || json.ok !== true) {
                updateResultByUploadId(x.uploadId, {
                    status: "Failed",
                    vendor: "Failed",
                    notes:
                        "error" in json
                            ? json.error ?? "Failed to process invoice"
                            : "Failed to process invoice",
                    processingStage: "Done",
                    processingProgress: 100,
                });
                return;
            }

            const api = json.result;

            updateResultByUploadId(x.uploadId, {
                processingStage: "Saving",
                processingProgress: 90,
                vendor: "Saving…",
            });

            updateResultByUploadId(x.uploadId, {
                status: api.status ?? "Needs Review",
                vendor: api.vendor ?? "Unknown Vendor",
                invoiceNumber: api.invoiceNumber ?? "-",
                poNumber: api.poNumber ?? "-",
                totalAmount: typeof api.totalAmount === "number" ? api.totalAmount : null,
                itemsCount: api.items?.length ?? 0,
                confidence: typeof api.confidence === "number" ? api.confidence : null,
                notes: null,
                processingStage: "Done",
                processingProgress: 100,
            });
        }

        async function worker() {
            while (true) {
                const current = idx;
                idx += 1;
                if (current >= items.length) return;
                await runOne(items[current]);
            }
        }

        await Promise.all(
            Array.from({ length: Math.max(1, concurrency) }, () => worker())
        );
    }

    async function kickProcess() {
        if (isBusyRef.current) return;

        const batch = pendingRef.current.splice(0);
        if (batch.length === 0) return;

        isBusyRef.current = true;
        setIsBusy(true);

        try {
            const uploaded = await uploadAllToStorageImmediate(batch);
            await processExtractMatchQueue(uploaded, 2);
            // ✅ Stay on Step 1 (no auto jump)
        } finally {
            isBusyRef.current = false;
            setIsBusy(false);

            if (pendingRef.current.length > 0) {
                void kickProcess();
            }
        }
    }

    const hasAnyFinished =
        results.some((r) => r.status !== "Processing") && results.length > 0;

    const canGoReview =
        results.some(
            (r) => r.status !== "Processing" && r.status !== "Failed"
        ) && results.length > 0;

    return (
        <div className="space-y-4">
            <Card className="p-4">
                <div
                    className={[
                        "relative rounded-xl border border-dashed p-6 transition cursor-pointer",
                        dragActive ? "bg-muted/50" : "bg-background",
                    ].join(" ")}
                    role="button"
                    tabIndex={0}
                    onClick={openPicker}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openPicker();
                        }
                    }}
                    onDragEnter={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                    }}
                    onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                    }}
                    onDragLeave={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                    }}
                    onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
                    }}
                >
                    <div className="flex flex-col items-center gap-2 text-center">
                        <div className="grid h-12 w-12 place-items-center rounded-2xl bg-muted">
                            <UploadCloud className="h-5 w-5" />
                        </div>

                        <div>
                            <p className="text-sm font-medium">
                                Drag & drop invoices here, or click anywhere to upload
                            </p>
                            <p className="text-xs text-muted-foreground">
                                PDF only • You can upload multiple files
                            </p>
                        </div>

                        <div className="mt-2 flex items-center gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    openPicker();
                                }}
                            >
                                Choose files
                            </Button>

                            {isBusy ? (
                                <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    Processing
                                </div>
                            ) : null}

                            <Button
                                type="button"
                                className="ml-1"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onContinue();
                                }}
                                disabled={!canGoReview}
                            >
                                Go to Review
                                <ArrowRight className="ml-2 h-4 w-4" />
                            </Button>
                        </div>

                        {infoMsg ? (
                            <div className="mt-2 text-xs text-muted-foreground">{infoMsg}</div>
                        ) : null}

                        <input
                            ref={inputRef}
                            className="hidden"
                            type="file"
                            accept="application/pdf"
                            multiple
                            onChange={(e) => {
                                if (!e.target.files) return;
                                addFiles(e.target.files);
                                e.currentTarget.value = "";
                            }}
                        />
                    </div>
                </div>
            </Card>

            {/* Results */}
            <div className="space-y-2">
                {(
                    results.map((r) => {
                        const statusIcon =
                            r.status === "Processing" ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                            ) : r.status === "Failed" ? (
                                <XCircle className="h-4 w-4" />
                            ) : (
                                <CheckCircle2 className="h-4 w-4" />
                            );

                        return (
                            <Card key={r.id} className="p-4">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <FileText className="h-4 w-4 text-muted-foreground" />
                                            <Badge
                                                variant={badgeVariantForStatus(r.status)}
                                                className="gap-1"
                                            >
                                                {statusIcon}
                                                {labelForStatus(r.status)}
                                            </Badge>
                                        </div>

                                        <div className="mt-2 truncate text-sm font-semibold">
                                            {r.vendor || "Unknown Vendor"}
                                        </div>

                                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                            <span>
                                                Invoice#:{" "}
                                                <span className="font-medium text-foreground">
                                                    {r.invoiceNumber || "-"}
                                                </span>
                                            </span>
                                            <span>
                                                PO#:{" "}
                                                <span className="font-medium text-foreground">
                                                    {r.poNumber || "-"}
                                                </span>
                                            </span>
                                        </div>

                                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                            <span>
                                                Total:{" "}
                                                <span className="font-medium text-foreground tabular-nums">
                                                    {typeof r.totalAmount === "number"
                                                        ? r.totalAmount.toLocaleString("en-US", {
                                                            style: "currency",
                                                            currency: "USD",
                                                        })
                                                        : "-"}
                                                </span>
                                            </span>

                                            <span>•</span>

                                            <span>
                                                Items:{" "}
                                                <span className="font-medium text-foreground">
                                                    {r.itemsCount}
                                                </span>
                                            </span>

                                            {typeof r.confidence === "number" ? (
                                                <>
                                                    <span>•</span>
                                                    <span>
                                                        Confidence:{" "}
                                                        <span className="font-medium text-foreground">
                                                            {r.confidence}%
                                                        </span>
                                                    </span>
                                                </>
                                            ) : null}
                                        </div>

                                        {r.status === "Processing" ? (
                                            <div className="mt-2">
                                                <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                                                    <span>{r.processingStage ?? "Processing"}</span>
                                                    <span>
                                                        {typeof r.processingProgress === "number"
                                                            ? `${r.processingProgress}%`
                                                            : ""}
                                                    </span>
                                                </div>

                                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                                                    <div
                                                        className="h-full rounded-full bg-primary transition-all duration-300"
                                                        style={{ width: `${r.processingProgress ?? 15}%` }}
                                                    />
                                                </div>
                                            </div>
                                        ) : null}

                                        <div
                                            className="mt-1 truncate text-[10px] text-muted-foreground"
                                            title={r.fileName}
                                        >
                                            {truncateFilename(r.fileName, 36)}
                                        </div>

                                        {r.notes ? (
                                            <div className="mt-2 text-xs text-destructive">
                                                {r.notes}
                                            </div>
                                        ) : null}
                                    </div>
                                </div>
                            </Card>
                        );
                    })
                )}
            </div>

            <RecentInvoices />

        </div>
    );
}
