"use client";

import * as React from "react";
import { UploadCloud, FileText, Loader2, CheckCircle2, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

import { createClient } from "@/utils/supabase/client";

import type {
    UploadFile,
    ExtractResult,
    ApiExtractResult,
    MatchStatus,
} from "../_components/types";

function truncateFilename(name: string, max = 32) {
    if (!name) return "";
    if (name.length <= max) return name;
    return name.slice(0, Math.max(0, max - 1)) + "…";
}

function isPdf(file: File) {
    return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function badgeVariantForStatus(status: MatchStatus):
    | "default"
    | "secondary"
    | "destructive"
    | "outline" {
    if (status === "Matched") return "default";
    if (status === "Needs Review") return "secondary";
    if (status === "No Match") return "outline";
    if (status === "Failed") return "destructive";
    return "secondary";
}

function labelForStatus(status: MatchStatus) {
    return status;
}

export default function IngestStep({ onContinue }: { onContinue: () => void }) {
    const [uploads, setUploads] = React.useState<UploadFile[]>([]);
    const [results, setResults] = React.useState<ExtractResult[]>([]);
    const [isBusy, setIsBusy] = React.useState(false);
    const isBusyRef = React.useRef(false);
    const pendingRef = React.useRef<UploadFile[]>([]);
    const [dragActive, setDragActive] = React.useState(false);

    function updateResultByUploadId(uploadId: string, patch: Partial<ExtractResult>) {
        setResults((prev) =>
            prev.map((r) => (r.uploadId === uploadId ? { ...r, ...patch } : r))
        );
    }

    function addFiles(fileList: FileList | File[]) {
        const arr = Array.from(fileList);
        const pdfs = arr.filter(isPdf);
        if (pdfs.length === 0) return;

        const newUploads = pdfs.map((file): UploadFile => ({
            id: crypto.randomUUID(),
            file,
            status: "uploading",
            progress: 0,
        }));

        setUploads((prev) => [...newUploads, ...prev]);

        // enqueue new uploads for processing
        pendingRef.current.push(...newUploads);
        void kickProcess();

        // Create placeholders right away (so UI shows immediately)
        const placeholders = newUploads.map((u): ExtractResult => ({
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
                // Mark upload done and attach storagePath
                updateResultByUploadId(uploadId, {
                    storagePath: s.value.storagePath,
                    vendor: "Uploaded ✓",
                });

                setUploads((prev) =>
                    prev.map((x) => (x.id === uploadId ? { ...x, status: "done" } : x))
                );
            } else {
                updateResultByUploadId(uploadId, {
                    status: "Failed",
                    vendor: "Upload failed",
                    notes: s.reason instanceof Error ? s.reason.message : "Upload failed",
                });

                setUploads((prev) =>
                    prev.map((x) => (x.id === uploadId ? { ...x, status: "done" } : x))
                );
            }
        });

        // return only successful uploads (to be processed)
        const ok = settled
            .map((s, i) => ({ s, u: currentUploads[i] }))
            .filter((x) => x.s.status === "fulfilled")
            .map((x) => ({
                uploadId: x.u.id,
                fileName: x.u.file.name,
                storagePath: (x.s as PromiseFulfilledResult<{ uploadId: string; storagePath: string }>).value
                    .storagePath,
            }));

        return ok;
    }

    async function processExtractMatchQueue(
        items: { uploadId: string; fileName: string; storagePath: string }[],
        concurrency = 2
    ) {
        let idx = 0;

        async function runOne(x: { uploadId: string; fileName: string; storagePath: string }) {
            updateResultByUploadId(x.uploadId, {
                status: "Processing",
                vendor: "Extracting & matching…",
                invoiceNumber: "—",
                poNumber: "—",
                totalAmount: null,
                itemsCount: 0,
                confidence: null,
                notes: null,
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
                    notes: "error" in json ? json.error ?? "Failed to process invoice" : "Failed to process invoice",
                });
                return;
            }

            const api = json.result;

            updateResultByUploadId(x.uploadId, {
                status: api.status ?? "Needs Review",
                vendor: api.vendor ?? "Unknown Vendor",
                invoiceNumber: api.invoiceNumber ?? "-",
                poNumber: api.poNumber ?? "-",
                totalAmount: typeof api.totalAmount === "number" ? api.totalAmount : null,
                itemsCount: api.items?.length ?? 0,
                confidence: typeof api.confidence === "number" ? api.confidence : null,
                notes: null,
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

        await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    }

    async function kickProcess() {
        if (isBusyRef.current) return;

        const batch = pendingRef.current.splice(0);
        if (batch.length === 0) return;

        isBusyRef.current = true;
        setIsBusy(true);

        try {
            // 1) Upload everything ASAP (parallel)
            const uploaded = await uploadAllToStorageImmediate(batch);

            // 2) Queue ONLY extract+match (2 at a time)
            await processExtractMatchQueue(uploaded, 2);

            // ✅ auto-continue once this batch is done
            const hasAnySuccess = results.some((r) => r.status !== "Failed");
            if (hasAnySuccess) onContinue();

        } finally {
            isBusyRef.current = false;
            setIsBusy(false);

            // if user added more files while busy, run again
            if (pendingRef.current.length > 0) {
                void kickProcess();
            }
        }
    }

    // Start is automatic; button removed
    const hasQueued = uploads.some((u) => u.status === "uploading");

    return (
        <div className="space-y-4">
            <Card className="p-4">
                <div
                    className={[
                        "relative rounded-xl border border-dashed p-6 transition",
                        dragActive ? "bg-muted/50" : "bg-background",
                    ].join(" ")}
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
                            <p className="text-sm font-medium">Drag & drop invoices here</p>
                            <p className="text-xs text-muted-foreground">PDF only • You can upload multiple files</p>
                        </div>

                        <div className="mt-2 flex items-center gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => {
                                    const el = document.getElementById("invoice-files") as HTMLInputElement | null;
                                    el?.click();
                                }}
                            >
                                Choose files
                            </Button>

                            {isBusy || hasQueued ? (
                                <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    Processing
                                </div>
                            ) : null}
                        </div>

                        <input
                            id="invoice-files"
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
                {results.length === 0 ? (
                    <div className="rounded-xl border bg-background p-8 text-center text-sm text-muted-foreground">
                        Upload PDFs to begin.
                    </div>
                ) : (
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
                                            <Badge variant={badgeVariantForStatus(r.status)} className="gap-1">
                                                {statusIcon}
                                                {labelForStatus(r.status)}
                                            </Badge>
                                        </div>

                                        {/* Vendor */}
                                        <div className="mt-2 truncate text-sm font-semibold">
                                            {r.vendor || "Unknown Vendor"}
                                        </div>

                                        {/* Invoice# + PO# */}
                                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                            <span>
                                                Invoice#: <span className="font-medium text-foreground">{r.invoiceNumber || "-"}</span>
                                            </span>
                                            <span>
                                                PO#: <span className="font-medium text-foreground">{r.poNumber || "-"}</span>
                                            </span>
                                        </div>

                                        {/* Total + Items */}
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
                                                Items: <span className="font-medium text-foreground">{r.itemsCount}</span>
                                            </span>

                                            {typeof r.confidence === "number" ? (
                                                <>
                                                    <span>•</span>
                                                    <span>
                                                        Confidence:{" "}
                                                        <span className="font-medium text-foreground">{r.confidence}%</span>
                                                    </span>
                                                </>
                                            ) : null}
                                        </div>

                                        {/* Filename */}
                                        <div
                                            className="mt-1 truncate text-[10px] text-muted-foreground"
                                            title={r.fileName}
                                        >
                                            {truncateFilename(r.fileName, 36)}
                                        </div>

                                        {r.notes ? (
                                            <div className="mt-2 text-xs text-destructive">{r.notes}</div>
                                        ) : null}
                                    </div>
                                </div>
                            </Card>
                        );
                    })
                )}
            </div>
        </div>
    );
}
