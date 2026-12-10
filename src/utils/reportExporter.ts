import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';

export interface ExportableReportPayload {
  reportType: string;
  title: string;
  generatedAt: string;
  dateRangeLabel: string;
  executiveSummary: string;
  verifiedMetrics: Array<{ label: string; value: string }>;
  tableHeaders: string[];
  tableRows: string[][];
  aiRecommendations: string[];
}

function safeSlug(input: string): string {
  return (input || 'metamate-report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportReportToCsv(payload: ExportableReportPayload): void {
  const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines: string[] = [
    [esc('MetaMate Report'), esc(payload.title)].join(','),
    [esc('Report Type'), esc(payload.reportType)].join(','),
    [esc('Date Range'), esc(payload.dateRangeLabel)].join(','),
    [esc('Generated At'), esc(payload.generatedAt)].join(','),
    '',
    [esc('VERIFIED METRICS'), esc('VALUE')].join(','),
    ...payload.verifiedMetrics.map((m) => [esc(m.label), esc(m.value)].join(',')),
    '',
    [esc('EXECUTIVE SUMMARY'), esc(payload.executiveSummary)].join(','),
    '',
    payload.tableHeaders.map(esc).join(','),
    ...payload.tableRows.map((row) => row.map(esc).join(',')),
    '',
    [esc('AI-GENERATED RECOMMENDATIONS (REQUIRES HUMAN APPROVAL FOR COMMITMENTS)')].join(','),
    ...payload.aiRecommendations.map((r, i) => [esc(`Rec ${i + 1}`), esc(r)].join(',')),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `${safeSlug(payload.title)}.csv`);
}

export function exportReportToExcel(payload: ExportableReportPayload): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Executive Summary & Verified Metrics
  const summaryRows = [
    ['MetaMate — Autonomous AI Sales & Business Intelligence'],
    ['Report Title', payload.title],
    ['Report Type', payload.reportType],
    ['Date Range', payload.dateRangeLabel],
    ['Generated At (UTC)', payload.generatedAt],
    ['Governance Notice', 'AI recommendations are advisory only. All binding commercial decisions require human approval.'],
    [],
    ['Executive Summary'],
    [payload.executiveSummary],
    [],
    ['Verified Metric', 'Observed Value'],
    ...payload.verifiedMetrics.map((m) => [m.label, m.value]),
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Executive Summary');

  // Sheet 2: Detailed Records Table
  const recordRows = [
    payload.tableHeaders.length ? payload.tableHeaders : ['Item', 'Detail'],
    ...(payload.tableRows.length ? payload.tableRows : [['No records available for selected period', '']]),
  ];
  const wsRecords = XLSX.utils.aoa_to_sheet(recordRows);
  XLSX.utils.book_append_sheet(wb, wsRecords, 'Records');

  // Sheet 3: AI Recommendations (Clearly Separated)
  const recRows = [
    ['#', 'AI-Generated Recommendation (Advisory — Human Approval Required)'],
    ...(payload.aiRecommendations.length
      ? payload.aiRecommendations.map((rec, i) => [i + 1, rec])
      : [[1, 'No pending AI recommendations.']]),
  ];
  const wsRecs = XLSX.utils.aoa_to_sheet(recRows);
  XLSX.utils.book_append_sheet(wb, wsRecs, 'AI Recommendations');

  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, `${safeSlug(payload.title)}.xlsx`);
}

export function exportReportToPdf(payload: ExportableReportPayload): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 42;
  const contentWidth = pageWidth - margin * 2;
  let y = 0;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 54) {
      doc.addPage();
      y = 48;
    }
  };

  // MetaMate Branded Header Strip (Solid Black + Orange Accent Bar)
  doc.setFillColor(10, 10, 10);
  doc.rect(0, 0, pageWidth, 74, 'F');
  doc.setFillColor(255, 107, 26);
  doc.rect(0, 74, pageWidth, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('MetaMate', margin, 32);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(210, 210, 210);
  doc.text(`${payload.reportType.toUpperCase()}  |  ${payload.dateRangeLabel}`, margin, 52);
  doc.text(`Generated: ${new Date(payload.generatedAt).toLocaleString()}`, pageWidth - margin, 52, {
    align: 'right',
  });

  y = 104;
  doc.setTextColor(10, 10, 10);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  const titleLines = doc.splitTextToSize(payload.title, contentWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 20 + 12;

  // Executive Summary Section
  doc.setFontSize(9);
  doc.setTextColor(255, 107, 26);
  doc.setFont('helvetica', 'bold');
  doc.text('EXECUTIVE SUMMARY', margin, y);
  y += 14;

  doc.setTextColor(40, 40, 40);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const summaryLines = doc.splitTextToSize(payload.executiveSummary || 'No summary available.', contentWidth);
  doc.text(summaryLines, margin, y);
  y += summaryLines.length * 14 + 18;

  // Verified Metrics Grid
  ensureSpace(90);
  doc.setFontSize(9);
  doc.setTextColor(10, 10, 10);
  doc.setFont('helvetica', 'bold');
  doc.text('VERIFIED STORED METRICS', margin, y);
  y += 12;

  const colW = contentWidth / 2 - 6;
  payload.verifiedMetrics.forEach((m, idx) => {
    const col = idx % 2;
    if (col === 0) ensureSpace(40);
    const x = margin + col * (colW + 12);
    doc.setFillColor(250, 250, 250);
    doc.setDrawColor(225, 225, 225);
    doc.roundedRect(x, y, colW, 34, 4, 4, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(110, 110, 110);
    doc.text(m.label.slice(0, 38), x + 10, y + 13);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(10, 10, 10);
    doc.text(String(m.value).slice(0, 34), x + 10, y + 27);

    if (col === 1 || idx === payload.verifiedMetrics.length - 1) {
      y += 42;
    }
  });

  y += 8;

  // Detailed Records Table
  if (payload.tableHeaders.length > 0 && payload.tableRows.length > 0) {
    ensureSpace(64);
    doc.setFontSize(9);
    doc.setTextColor(10, 10, 10);
    doc.setFont('helvetica', 'bold');
    doc.text('SUPPORTING RECORDS', margin, y);
    y += 12;

    const colCount = Math.min(payload.tableHeaders.length, 6);
    const cellW = contentWidth / colCount;

    // Header Row
    doc.setFillColor(10, 10, 10);
    doc.rect(margin, y, contentWidth, 20, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    for (let c = 0; c < colCount; c++) {
      doc.text(String(payload.tableHeaders[c] || '').slice(0, 20), margin + c * cellW + 5, y + 13);
    }
    y += 20;

    // Body Rows
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    payload.tableRows.slice(0, 28).forEach((row, rIdx) => {
      ensureSpace(22);
      if (rIdx % 2 === 1) {
        doc.setFillColor(250, 250, 250);
        doc.rect(margin, y, contentWidth, 18, 'F');
      }
      doc.setTextColor(35, 35, 35);
      for (let c = 0; c < colCount; c++) {
        const val = String(row[c] ?? '');
        doc.text(val.slice(0, Math.max(12, Math.floor(cellW / 4.8))), margin + c * cellW + 5, y + 12);
      }
      y += 18;
    });
    y += 14;
  }

  // AI Recommendations (Clearly Distinguished)
  if (payload.aiRecommendations.length > 0) {
    ensureSpace(60);
    doc.setFontSize(9);
    doc.setTextColor(255, 107, 26);
    doc.setFont('helvetica', 'bold');
    doc.text('AI-GENERATED RECOMMENDATIONS (ADVISORY — HUMAN APPROVAL REQUIRED)', margin, y);
    y += 14;

    doc.setTextColor(45, 45, 45);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    payload.aiRecommendations.forEach((rec, i) => {
      const lines = doc.splitTextToSize(`${i + 1}. ${rec}`, contentWidth);
      ensureSpace(lines.length * 13 + 6);
      doc.text(lines, margin, y);
      y += lines.length * 13 + 4;
    });
  }

  // Footer across pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(230, 230, 230);
    doc.line(margin, pageHeight - 36, pageWidth - margin, pageHeight - 36);
    doc.setFontSize(8);
    doc.setTextColor(130, 130, 130);
    doc.text(
      'MetaMate AI Business Intelligence · Verified records separated from AI estimates · Final decisions require human authorization',
      margin,
      pageHeight - 22
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 22, { align: 'right' });
  }

  doc.save(`${safeSlug(payload.title)}.pdf`);
}

export function exportReportInFormat(
  payload: ExportableReportPayload,
  format: 'PDF' | 'CSV' | 'Excel'
): void {
  if (format === 'PDF') {
    exportReportToPdf(payload);
  } else if (format === 'Excel') {
    exportReportToExcel(payload);
  } else {
    exportReportToCsv(payload);
  }
}
