"use client";

import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

import { CheckCircle2, FileUp, Loader2, Trash2 } from "lucide-react";

import type {
    UploadFile,
    ExtractStatus,
    ExtractResult,
    ApiExtractResult,
    MatchStatus,
} from "./types";

function updateResultByUploadId(uploadId: string, patch: Partial<ExtractResult>) {
    setResults((prev) =>
        prev.map((r) => (r.uploadId === uploadId ? { ...r, ...patch } : r))
    );
}


function truncateFilename(name: string, max = 32) {
    if (!name) return "";
    if (name.length <= max) return name;
    return name.slice(0, Math.max(0, max - 1)) + "…";
}


// ---------- Safe helpers (no `any`) ----------
function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null;
}

function isApiExtractResult(v: unknown): v is ApiExtractResult {
    if (!isRecord(v)) return false;
    if (typeof v.fileName !== "string") return false;
    if (typeof v.id !== "string") return false;
    if (typeof v.status !== "string") return false;
    return true;
}

// ---------- Component ----------
export default function IngestStep({ onContinue }: { onContinue: () => void }) {
    // Upload
    const [uploads, setUploads] = React.useState<UploadFile[]>([]);

    // Extract + Match
    const [extractState, setExtractState] =
        React.useState<ExtractStatus>("Idle");
    const [extractProgress, setExtractProgress] = React.useState(0);
    const [results, setResults] = React.useState<ExtractResult[]>([]);

    const selectedFiles = React.useMemo(() => uploads.map((u) => u.file), [uploads]);

    // -------------------------------
    // Add files (from browse or drop)
    // -------------------------------
    function addFiles(picked: File[]) {
        if (picked.length === 0) return;

        const filtered = picked.filter((f) => {
            const isPdf =
                f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
            const isImage = f.type.startsWith("image/");
            return isPdf || isImage;
        });

        setUploads((prev) => {
            const existingKeys = new Set(prev.map((u) => `${u.file.name}:${u.file.size}`));
            const next: UploadFile[] = [...prev];

            for (const f of filtered) {
                const key = `${f.name}:${f.size}`;
                if (existingKeys.has(key)) continue;

                next.push({
                    id: crypto.randomUUID(),
                    file: f,
                    status: "uploading",
                    progress: 0,
                });
            }

            return next;
        });

        // Reset extraction when files change
        setExtractState("Idle");
        setExtractProgress(0);
        setResults([]);
        lastExtractKeyRef.current = "";
    }

    function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
        addFiles(Array.from(e.target.files ?? []));
        e.target.value = "";
    }

    // --------------------------------
    // Upload animation (fake progress)
    // --------------------------------
    const intervalsRef = React.useRef<Map<string, number>>(new Map());

    React.useEffect(() => {
        // start an interval for each "uploading" file
        for (const u of uploads) {
            if (u.status !== "uploading") continue;
            if (intervalsRef.current.has(u.id)) continue;

            let p = u.progress;

            const timerId = window.setInterval(() => {
                p += Math.floor(Math.random() * 14 + 6); // +6..+19
                if (p >= 100) p = 100;

                setUploads((prev) =>
                    prev.map((x) => (x.id === u.id ? { ...x, progress: p } : x))
                );

                if (p === 100) {
                    window.clearInterval(timerId);
                    intervalsRef.current.delete(u.id);

                    setUploads((prev) =>
                        prev.map((x) =>
                            x.id === u.id ? { ...x, status: "done", progress: 100 } : x
                        )
                    );
                }
            }, 220);

            intervalsRef.current.set(u.id, timerId);
        }

        return () => {
            // don’t clear intervals on each render
        };
    }, [uploads]);

    React.useEffect(() => {
        // cleanup on unmount
        return () => {
            for (const [, id] of intervalsRef.current.entries()) {
                window.clearInterval(id);
            }
            intervalsRef.current.clear();
        };
    }, []);

    function removeFile(uploadId: string) {
        const timerId = intervalsRef.current.get(uploadId);
        if (timerId) {
            window.clearInterval(timerId);
            intervalsRef.current.delete(uploadId);
        }

        setUploads((prev) => prev.filter((u) => u.id !== uploadId));

        // reset extract
        setExtractState("Idle");
        setExtractProgress(0);
        setResults([]);
        lastExtractKeyRef.current = "";
    }

    function clearAll() {
        for (const [, id] of intervalsRef.current.entries()) {
            window.clearInterval(id);
        }
        intervalsRef.current.clear();

        setUploads([]);
        setExtractState("Idle");
        setExtractProgress(0);
        setResults([]);
        lastExtractKeyRef.current = "";
    }

    const doneCount = uploads.filter((u) => u.status === "done").length;
    const uploadingCount = uploads.filter((u) => u.status === "uploading").length;

    const overallUploadProgress = React.useMemo(() => {
        if (uploads.length === 0) return 0;
        const sum = uploads.reduce((acc, u) => acc + u.progress, 0);
        return Math.round(sum / uploads.length);
    }, [uploads]);

    const allUploaded = uploads.length > 0 && doneCount === uploads.length;

    // --------------------------------
    // Extract + Match
    // --------------------------------
    const lastExtractKeyRef = React.useRef<string>("");

    const extractKey = React.useMemo(() => {
        return uploads.map((u) => `${u.file.name}:${u.file.size}`).join("|");
    }, [uploads]);

    async function runExtractAndMatch() {
        if (!allUploaded) return;
        if (selectedFiles.length === 0) return;

        setExtractState("Processing");
        setExtractProgress(5);

        // placeholders
        setResults(
            uploads.map((u) => ({
                id: crypto.randomUUID(),
                uploadId: u.id,
                fileName: u.file.name,
                status: "Processing",
                vendor: "—",
                invoiceNumber: "—",
                poNumber: "—",
                totalAmount: null,
                itemsCount: 0,
                confidence: null,
                notes: null,
                storagePath: null,
            }))
        );

        let tickId: number | null = null;
        tickId = window.setInterval(() => {
            setExtractProgress((p) => {
                if (p >= 90) return p;
                return Math.min(90, p + Math.floor(Math.random() * 6 + 3));
            });
        }, 400);

        try {
            const form = new FormData();
            selectedFiles.forEach((f) => form.append("files", f));
            form.append("mode", "mock");

            const res = await fetch("/api/invoice-ingestion", {
                method: "POST",
                body: form,
            });

            const json: unknown = await res.json();

            if (!res.ok) {
                const msg =
                    isRecord(json) && typeof json.error === "string"
                        ? json.error
                        : "Ingestion failed";
                throw new Error(msg);
            }

            const rawResults: unknown = isRecord(json) ? json.results : null;
            const arrayResults = Array.isArray(rawResults) ? rawResults : [];
            const apiResults = arrayResults.filter(isApiExtractResult);

            setResults(
                apiResults.map((r) => {
                    const upload = uploads.find((u) => u.file.name === r.fileName) ?? null;

                    return {
                        id: r.id,
                        uploadId: upload?.id ?? null,
                        fileName: r.fileName,
                        status: r.status,
                        vendor: r.vendor ?? "—",
                        invoiceNumber: r.invoiceNumber ?? "—",
                        poNumber: r.poNumber ?? "—",
                        totalAmount: r.totalAmount ?? null,
                        itemsCount: Array.isArray(r.items) ? r.items.length : 0,
                        confidence: typeof r.confidence === "number" ? r.confidence : null,
                        notes: typeof r.notes === "string" ? r.notes : null,
                        storagePath: null,
                    } satisfies ExtractResult;
                })
            );

            setExtractProgress(100);
            setExtractState("Done");
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            setResults((prev) =>
                prev.map((x) => ({ ...x, status: "Failed", notes: msg }))
            );
            setExtractProgress(100);
            setExtractState("Failed");
        } finally {
            if (tickId) window.clearInterval(tickId);
        }
    }

    // Auto-run extract once uploads finish
    React.useEffect(() => {
        if (!allUploaded) return;
        if (!extractKey) return;
        if (lastExtractKeyRef.current === extractKey) return;
        if (extractState === "Processing") return;

        lastExtractKeyRef.current = extractKey;
        runExtractAndMatch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allUploaded, extractKey]);

    const canContinueToReview = extractState === "Done" && results.length > 0;

    // ✅ Show ONE progress bar at a time
    const showUploadBar = uploads.length > 0 && !allUploaded;
    const showExtractBar = allUploaded && extractState === "Processing";

    return (
        <Card className="rounded-2xl">
            <CardHeader className="space-y-1">
                <CardTitle className="text-base">Step 1 — Ingest</CardTitle>
                <p className="text-sm text-muted-foreground">
                    Upload invoices → we automatically extract & match line items.
                </p>
            </CardHeader>

            <CardContent className="space-y-4">
                <div className="rounded-2xl border bg-muted/20 p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                            <div className="flex items-center gap-2">
                                <FileUp className="h-4 w-4" />
                                <p className="text-sm font-medium">Upload invoices</p>
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                                Supported: PDF, JPG, PNG.
                            </p>
                        </div>

                        <div className="flex items-center gap-2">
                            <Button asChild className="rounded-xl gap-2">
                                <label>
                                    <input
                                        type="file"
                                        multiple
                                        accept="application/pdf,image/*"
                                        className="hidden"
                                        onChange={onPickFiles}
                                    />
                                    <FileUp className="h-4 w-4" />
                                    Choose files
                                </label>
                            </Button>

                            <Button
                                variant="ghost"
                                onClick={clearAll}
                                className="rounded-xl"
                                disabled={uploads.length === 0 || extractState === "Processing"}
                            >
                                Clear
                            </Button>

                            <Button
                                variant="secondary"
                                className="rounded-xl"
                                onClick={runExtractAndMatch}
                                disabled={!allUploaded || extractState === "Processing"}
                                title={!allUploaded ? "Wait for upload to finish" : ""}
                            >
                                Re-run Extract
                            </Button>
                        </div>
                    </div>

                    {uploads.length === 0 && <DragDropBox onFiles={addFiles} />}

                    {uploads.length > 0 && (
                        <div className="mt-4 space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <Badge className="rounded-full">Files: {uploads.length}</Badge>
                                <Badge variant="secondary" className="rounded-full">
                                    Uploaded: {doneCount}
                                </Badge>
                                <Badge variant="outline" className="rounded-full">
                                    Uploading: {uploadingCount}
                                </Badge>
                            </div>

                            {showUploadBar && (
                                <UnifiedProgress
                                    title="Uploading"
                                    value={overallUploadProgress}
                                    rightText={`${overallUploadProgress}%`}
                                />
                            )}

                            {showExtractBar && (
                                <UnifiedProgress
                                    title="Extracting & matching"
                                    value={extractProgress}
                                    rightText={`${extractProgress}%`}
                                    leftIcon={
                                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                                    }
                                />
                            )}
                            {/* ✅ progress bars auto-hide when done */}
                        </div>
                    )}
                </div>

                {/* Results */}
                <div className="overflow-hidden rounded-xl border bg-background">
                    {results.length === 0 ? (
                        <div className="p-4">
                            <p className="text-sm text-muted-foreground">
                                Results will appear here after extraction.
                            </p>
                        </div>
                    ) : (
                        results.map((r) => (
                            <div key={r.id} className="px-3 py-3">
                                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            {/* Vendor (bold) */}
                                            <div className="truncate text-sm font-semibold">
                                                {r.vendor || "Unknown Vendor"}
                                            </div>

                                            {/* Invoice# + PO# */}
                                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                                <span>
                                                    Invoice#:{" "}
                                                    <span className="font-medium text-foreground">
                                                        {r.invoiceNumber || "-"}
                                                    </span>
                                                </span>
                                                <span>
                                                    PO#:{" "}
                                                    <span className="font-medium text-foreground">{r.poNumber || "-"}</span>
                                                </span>
                                            </div>

                                            {/* Total + Items in 1 clean row (no container) */}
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
                                                    <span className="font-medium text-foreground">{r.itemsCount}</span>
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

                                            {/* Filename (very small) */}
                                            <div className="mt-1 truncate text-[10px] text-muted-foreground"
                                                title={r.fileName}
                                            >
                                                {truncateFilename(r.fileName, 32)}
                                            </div>
                                        </div>
                                    </div>




                                    <div className="flex items-center gap-2">
                                        <InvoiceStatusPill status={r.status} />
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="rounded-xl"
                                            aria-label="Remove"
                                            onClick={() => {
                                                if (r.uploadId) removeFile(r.uploadId);
                                            }}
                                            disabled={!r.uploadId || extractState === "Processing"}
                                            title={!r.uploadId ? "Cannot remove" : "Remove file"}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                </div>
                                <Separator className="mt-3" />
                            </div>
                        ))
                    )}
                </div>

                <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-muted-foreground">
                        Next: Review will let users confirm every line item match.
                    </div>

                    <Button
                        className="rounded-xl"
                        disabled={!canContinueToReview}
                        onClick={onContinue}
                        title={!canContinueToReview ? "Finish extraction first" : ""}
                    >
                        Continue to Review
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
}

// ---------- Small UI pieces ----------
function UnifiedProgress({
    title,
    value,
    rightText,
    leftIcon,
}: {
    title: string;
    value: number;
    rightText: string;
    leftIcon?: React.ReactNode;
}) {
    return (
        <div className="rounded-xl border bg-background p-3">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                    {leftIcon ?? <CheckCircle2 className="h-4 w-4 text-muted-foreground" />}
                    <p className="text-xs text-muted-foreground">{title}</p>
                </div>
                <p className="text-xs text-muted-foreground">{rightText}</p>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${value}%` }} />
            </div>
        </div>
    );
}

function DragDropBox({ onFiles }: { onFiles: (files: File[]) => void }) {
    const inputRef = React.useRef<HTMLInputElement | null>(null);
    const [isOver, setIsOver] = React.useState(false);

    function handleDrop(e: React.DragEvent<HTMLDivElement>) {
        e.preventDefault();
        e.stopPropagation();
        setIsOver(false);

        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length) onFiles(files);
    }

    function handleBrowse(e: React.ChangeEvent<HTMLInputElement>) {
        const files = Array.from(e.target.files ?? []);
        if (files.length) onFiles(files);
        e.target.value = "";
    }

    return (
        <div
            className={`mt-4 rounded-2xl border bg-background p-6 transition-colors ${isOver ? "border-primary bg-primary/5" : "border-dashed"
                }`}
            onDragEnter={(e) => {
                e.preventDefault();
                setIsOver(true);
            }}
            onDragOver={(e) => {
                e.preventDefault();
                setIsOver(true);
            }}
            onDragLeave={(e) => {
                e.preventDefault();
                setIsOver(false);
            }}
            onDrop={handleDrop}
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
            }}
            aria-label="Upload invoices"
        >
            <input
                ref={inputRef}
                type="file"
                multiple
                accept="application/pdf,image/*"
                className="hidden"
                onChange={handleBrowse}
            />

            <div className="flex flex-col items-center text-center">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-muted">
                    <FileUp className="h-5 w-5 text-muted-foreground" />
                </div>
                <p className="mt-3 text-sm font-medium">Drag & drop invoices here</p>
                <p className="mt-1 text-xs text-muted-foreground">
                    or click to browse (PDF, JPG, PNG)
                </p>
            </div>
        </div>
    );
}

function InvoiceStatusPill({ status }: { status: MatchStatus }) {
    const s = String(status);

    const cls =
        s === "Matched"
            ? "bg-primary/10 text-primary border-primary/20"
            : s === "Needs Review"
                ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20"
                : s === "No Match"
                    ? "bg-muted text-muted-foreground border-muted-foreground/10"
                    : s === "Failed"
                        ? "bg-destructive/10 text-destructive border-destructive/20"
                        : "bg-muted text-muted-foreground border-muted-foreground/10";

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2 py-1 text-[11px] font-medium ${cls}`}
        >
            {s}
        </span>
    );
}
