export type UploadStatus = "uploading" | "done";

export type UploadFile = {
  id: string;
  file: File;
  status: UploadStatus;
  progress: number; // 0..100
};

export type ExtractStatus = "Idle" | "Processing" | "Done" | "Failed";

export type MatchStatus =
  | "Matched"
  | "Needs Review"
  | "No Match"
  | "Failed"
  | "Processing";

export type ApiLineItem = {
  description: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
};

export type ApiExtractResult = {
  id: string;
  fileName: string;
  status: Exclude<MatchStatus, "Processing">;
  vendor?: string;
  invoiceNumber?: string;
  poNumber?: string;
  totalAmount?: number;
  confidence?: number;
  notes?: string;
  items?: ApiLineItem[];
};

export type ExtractResult = {
  id: string;
  uploadId: string | null;
  fileName: string;
  status: MatchStatus;

  vendor: string;
  invoiceNumber: string;
  poNumber: string;

  totalAmount: number | null; // ✅ ADD THIS

  itemsCount: number;
  confidence: number | null;
  notes: string | null;
  storagePath: string | null;
};

