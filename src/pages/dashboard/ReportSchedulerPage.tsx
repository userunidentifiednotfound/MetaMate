import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  Download,
  Play,
  Plus,
  RefreshCw,
  FileSpreadsheet,
  FileText,
  MailCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  PHASE4_REPORT_TYPES,
  phase4Api,
  type Phase4ReportType,
  type ReportHistoryRecord,
  type ReportScheduleRecord,
} from '../../services/phase4Api';
import { exportReportInFormat } from '../../utils/reportExporter';

export function ReportSchedulerPage() {
  const { state, notify } = useApp();
  const [schedules, setSchedules] = useState<ReportScheduleRecord[]>([]);
  const [history, setHistory] = useState<ReportHistoryRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [runningId, setRunningId] = useState<string | null>(null);

  // Instant Export Studio State
  const [studioType, setStudioType] = useState<Phase4ReportType>('Executive Business Report');
  const [studioRange, setStudioRange] = useState<string>('Last 30 Days');
  const [studioExporting, setStudioExporting] = useState<boolean>(false);

  // New Schedule Form State
  const [name, setName] = useState<string>('');
  const [reportType, setReportType] = useState<Phase4ReportType>('Weekly Sales Report');
  const [cadence, setCadence] = useState<'Daily' | 'Weekly' | 'Monthly' | 'Custom'>('Weekly');
  const [exportFormat, setExportFormat] = useState<'PDF' | 'CSV' | 'Excel'>('PDF');
  const [deliveryEmail, setDeliveryEmail] = useState<string>(state.settings.email || '');
  const [emailAuthorized, setEmailAuthorized] = useState<boolean>(false);
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await phase4Api.listSchedules();
      setSchedules(res.schedules);
      setHistory(res.history);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load report schedules.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleInstantExport = async (format: 'PDF' | 'CSV' | 'Excel') => {
    setStudioExporting(true);
    try {
      const { payload } = await phase4Api.compileReport(studioType, {
        dateRangeLabel: studioRange,
      });
      exportReportInFormat(payload, format);
      notify(`Downloaded ${studioType} (${format}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Report export failed.', 'error');
    } finally {
      setStudioExporting(false);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      notify('Enter a schedule name.', 'error');
      return;
    }
    setCreating(true);
    try {
      const res = await phase4Api.createSchedule({
        name: name.trim(),
        reportType,
        cadence,
        exportFormat,
        deliveryEmail: deliveryEmail.trim(),
        emailAuthorized,
        customStartDate: cadence === 'Custom' ? customStartDate : undefined,
        customEndDate: cadence === 'Custom' ? customEndDate : undefined,
        actor: state.settings.fullName,
      });
      setSchedules(res.schedules);
      setHistory(res.history);
      setName('');
      notify(`Created ${cadence} schedule for ${reportType}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create schedule.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRunScheduleNow = async (sched: ReportScheduleRecord) => {
    setRunningId(sched.id);
    try {
      const result = await phase4Api.runReportNow({
        scheduleId: sched.id,
        reportType: sched.reportType,
        exportFormat: sched.exportFormat,
        dateRangeLabel: `${sched.cadence} Run · ${new Date().toLocaleDateString()}`,
        recipientEmail: sched.deliveryEmail,
        emailAuthorized: sched.emailAuthorized,
        actor: state.settings.fullName,
      });
      exportReportInFormat(result.payload, sched.exportFormat);
      notify(`Generated ${sched.reportType} (${sched.exportFormat}). ${result.deliveryStatus}`, 'success');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Manual report execution failed.', 'error');
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0A0A0A] tracking-tight">
            Report Generation & Automated Scheduler
          </h2>
          <p className="text-sm text-neutral-500 mt-0.5">
            Generate all 8 MetaMate executive reports on demand or schedule recurring PDF, Excel, and CSV deliveries.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:border-neutral-300 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* On-Demand Export Studio (All 8 Reports) */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#0A0A0A]">
              On-Demand Branded Export Studio
            </h3>
            <p className="text-xs text-neutral-500">
              Every export separates verified stored records from AI-generated advisory recommendations.
            </p>
          </div>
          <span className="text-xs font-mono text-neutral-500">8 Report Templates</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">Report Template</label>
            <select
              value={studioType}
              onChange={(e) => setStudioType(e.target.value as Phase4ReportType)}
              className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
            >
              {PHASE4_REPORT_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">Date Window Label</label>
            <select
              value={studioRange}
              onChange={(e) => setStudioRange(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
            >
              <option value="Last 7 Days">Last 7 Days</option>
              <option value="Last 30 Days">Last 30 Days</option>
              <option value="Last 90 Days">Last 90 Days</option>
              <option value="Quarter to Date">Quarter to Date</option>
              <option value="All Stored Records">All Stored Records</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={studioExporting}
              onClick={() => void handleInstantExport('PDF')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              disabled={studioExporting}
              onClick={() => void handleInstantExport('Excel')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={studioExporting}
              onClick={() => void handleInstantExport('CSV')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:bg-[#FAFAFA] rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Create Schedule + Active Schedules */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleCreateSchedule}
          className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3.5 h-fit"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-[#FF6B1A]" />
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Create Automated Schedule</h3>
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">Schedule Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Monday CRO Pipeline Digest"
              className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">Report Type</label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as Phase4ReportType)}
              className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
            >
              {PHASE4_REPORT_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1">Frequency</label>
              <select
                value={cadence}
                onChange={(e) =>
                  setCadence(e.target.value as 'Daily' | 'Weekly' | 'Monthly' | 'Custom')
                }
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
              >
                <option value="Daily">Daily</option>
                <option value="Weekly">Weekly</option>
                <option value="Monthly">Monthly</option>
                <option value="Custom">Custom Range</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1">Format</label>
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as 'PDF' | 'CSV' | 'Excel')}
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
              >
                <option value="PDF">PDF</option>
                <option value="Excel">Excel</option>
                <option value="CSV">CSV</option>
              </select>
            </div>
          </div>

          {cadence === 'Custom' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Start Date</label>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#FAFAFA] border border-neutral-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">End Date</label>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#FAFAFA] border border-neutral-200 rounded-lg"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">
              Recipient Email (Optional)
            </label>
            <input
              type="email"
              value={deliveryEmail}
              onChange={(e) => setDeliveryEmail(e.target.value)}
              placeholder="exec-team@company.com"
              className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
            />
          </div>

          <label className="flex items-start gap-2 text-xs text-neutral-600 cursor-pointer">
            <input
              type="checkbox"
              checked={emailAuthorized}
              onChange={(e) => setEmailAuthorized(e.target.checked)}
              className="mt-0.5 accent-[#FF6B1A]"
            />
            <span>
              Authorized email integration enabled (otherwise stored locally in dashboard history only)
            </span>
          </label>

          <button
            type="submit"
            disabled={creating}
            className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 disabled:opacity-50 rounded-lg transition-colors"
          >
            {creating ? 'Saving Schedule...' : 'Save Automated Schedule'}
          </button>
        </form>

        {/* Active Schedules List */}
        <div className="lg:col-span-2 bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#FF6B1A]" />
              <h3 className="text-sm font-semibold text-[#0A0A0A]">Active Report Schedules</h3>
            </div>
            <span className="text-xs font-mono text-neutral-500">{schedules.length} configured</span>
          </div>

          <div className="divide-y divide-neutral-200">
            {schedules.map((sched) => (
              <div
                key={sched.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FAFAFA]"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-[#0A0A0A]">{sched.name}</p>
                    <span className="text-[11px] font-mono text-[#FF6B1A] font-semibold">
                      {sched.cadence} · {sched.exportFormat}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600">{sched.reportType}</p>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-500">
                    <span className="inline-flex items-center gap-1">
                      <MailCheck className="w-3 h-3" />
                      {sched.emailAuthorized && sched.deliveryEmail
                        ? `Authorized email: ${sched.deliveryEmail}`
                        : 'Dashboard download only (Email not authorized)'}
                    </span>
                    {sched.nextRunAt && (
                      <span className="font-mono">
                        Next: {new Date(sched.nextRunAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={runningId === sched.id}
                  onClick={() => void handleRunScheduleNow(sched)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  <Play className="w-3 h-3" />
                  <span>{runningId === sched.id ? 'Running...' : 'Run Now'}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Report History Table */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Generated Report History</h3>
            <p className="text-xs text-neutral-500">
              Audit trail of manual and scheduled report runs with instant re-export in PDF, Excel, or CSV.
            </p>
          </div>
          <span className="text-xs font-mono text-neutral-500">{history.length} archived runs</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#FAFAFA] border-b border-neutral-200 text-neutral-500 uppercase text-[11px]">
                <th className="py-3 px-4">Report</th>
                <th className="py-3 px-3">Date Range</th>
                <th className="py-3 px-3">Delivery Status</th>
                <th className="py-3 px-3">Generated At</th>
                <th className="py-3 px-4 text-right">Download</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-neutral-500">
                    Click &quot;Run Now&quot; on any schedule above to generate and archive a report snapshot.
                  </td>
                </tr>
              ) : (
                history.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FAFAFA]">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#0A0A0A]">{item.reportType}</p>
                      <p className="text-[11px] text-neutral-500">{item.triggerMode}</p>
                    </td>
                    <td className="py-3 px-3 text-neutral-700">{item.dateRangeLabel}</td>
                    <td className="py-3 px-3 text-neutral-600">{item.deliveryStatus}</td>
                    <td className="py-3 px-3 font-mono text-neutral-500">
                      {new Date(item.generatedAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => exportReportInFormat(item.payload, 'PDF')}
                          className="px-2 py-1 text-[11px] font-semibold text-white bg-[#0A0A0A] rounded hover:bg-neutral-800"
                        >
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => exportReportInFormat(item.payload, 'Excel')}
                          className="px-2 py-1 text-[11px] font-medium text-[#0A0A0A] bg-white border border-neutral-200 rounded hover:bg-[#FAFAFA]"
                        >
                          Excel
                        </button>
                        <button
                          type="button"
                          onClick={() => exportReportInFormat(item.payload, 'CSV')}
                          className="px-2 py-1 text-[11px] font-medium text-[#0A0A0A] bg-white border border-neutral-200 rounded hover:bg-[#FAFAFA]"
                        >
                          CSV
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
