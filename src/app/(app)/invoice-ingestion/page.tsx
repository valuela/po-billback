"use client";

import * as React from "react";
import IngestStep from "./_components/ingest-step";
import ReviewStep from "./_components/review-step";
import CompactStepper2 from "./_components/stepper";

type Step = 1 | 2;

export default function InvoiceIngestionPage() {
    const [step, setStep] = React.useState<Step>(1);

    return (
        <div className="space-y-4">
            <div>
                <h1 className="text-xl font-semibold">Invoice Ingestion</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                    Upload invoices and we’ll automatically extract & match line items.
                </p>
            </div>

            <div className="flex items-center justify-between gap-3">
                <CompactStepper2 step={step} />
            </div>

            {step === 1 ? (
                <IngestStep onContinue={() => setStep(2)} />
            ) : (
                <ReviewStep onBack={() => setStep(1)} />
            )}
        </div>
    );
}
