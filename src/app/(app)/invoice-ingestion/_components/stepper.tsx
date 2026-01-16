import * as React from "react";

export default function CompactStepper2({ step }: { step: 1 | 2 }) {
    const steps: Array<{ n: 1 | 2; label: string }> = [
        { n: 1, label: "Ingest" },
        { n: 2, label: "Review" },
    ];

    return (
        <div className="flex items-center gap-2 overflow-x-auto">
            {steps.map((s, idx) => {
                const isDone = s.n < step;
                const isActive = s.n === step;

                return (
                    <div key={s.n} className="flex items-center gap-2 shrink-0">
                        <div
                            className={`grid h-7 w-7 place-items-center rounded-full border text-xs font-semibold transition-colors ${isActive
                                    ? "bg-primary text-primary-foreground border-primary"
                                    : isDone
                                        ? "bg-muted border-muted-foreground/20 text-foreground"
                                        : "bg-background text-muted-foreground"
                                }`}
                            aria-current={isActive ? "step" : undefined}
                        >
                            {s.n}
                        </div>

                        <p
                            className={`text-xs font-medium whitespace-nowrap ${isActive ? "text-foreground" : "text-muted-foreground"
                                }`}
                        >
                            {s.label}
                        </p>

                        {idx < steps.length - 1 && (
                            <div
                                className={`mx-1 h-[2px] w-8 rounded-full ${isDone ? "bg-primary/50" : "bg-muted"
                                    }`}
                                aria-hidden="true"
                            />
                        )}
                    </div>
                );
            })}
        </div>
    );
}
