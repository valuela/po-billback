"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function ReviewStep({ onBack }: { onBack: () => void }) {
    return (
        <Card className="rounded-2xl">
            <CardHeader className="space-y-1">
                <CardTitle className="text-base">Step 2 — Review</CardTitle>
                <p className="text-sm text-muted-foreground">
                    Next step: line-item review UI.
                </p>
            </CardHeader>
            <CardContent>
                <Button variant="outline" className="rounded-xl" onClick={onBack}>
                    Back to Ingest
                </Button>
            </CardContent>
        </Card>
    );
}
