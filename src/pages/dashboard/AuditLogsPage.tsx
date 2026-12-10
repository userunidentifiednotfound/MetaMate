import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Lock,
  RefreshCw,
  Download,
  CheckCircle2,
  XCircle,
  UserCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  getActiveRbacRole,
  phase4Api,
  setActiveRbacRole,
  type AuditLogRecord,
  type WorkspaceRbacRole,
} from '../../services/phase4Api';
import { phase3Api } from '../../services/phase3Api';
import type { ApprovalRequestRecord } from '../../types/metamate';
import { exportReportToCsv, exportReportToPdf } from '../../utils/reportExporter';

const PROHIBITED_ACTIONS = [
  'Independently confirming deals or closing contracts',
  'Accepting legal terms or procurement agreements',
  'Committing custom pricing or unauthorized discounts',
  'Promising binding delivery dates or SLAs',
  'Making financial commitments or payment promises',
  'Sending binding commercial proposals without approval',
  'Confirming customer orders or invoices',
  'Making final executive business decisions',
];

const RBAC_ROLES: Array<{ role: WorkspaceRbacRole; summary: string }> = [
  { role: 'Admin', summary: 'Full read, write, governance, approval, and schedule permissions' },
  { role: 'Sales Manager', summary: 'Approve drafts, update leads, manage alerts, and schedule reports' },
  { role: 'Analyst', summary: 'Read analytics, run BI queries, and compile reports (write restricted)' },
  { role: 'Viewer', summary: 'Strictly read-only access; all mutating API requests blocked (HTTP 403)' },
];

export function AuditLogsPage() {
  const { state, notify } = useApp();
  const [activeRole, setActiveRoleState] = useState<WorkspaceRbacRole>(getActiveRbacRole());
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestRecord[]>([]);
  const [originFilter, setOriginFilter] = useState<string>('All');
  const [loading, setLoading] = useState<boolean>(true);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [auditRes, approvalRes] = await Promise.all([
        phase4Api.listAuditLogs(120),
        phase3Api.listApprovals(),
      ]);
      setLogs(auditRes.logs);
      setApprovals(approvalRes.approvals);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load governance logs.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleRoleSwitch = (role: WorkspaceRbacRole) => {
    setActiveRbacRole(role);
    setActiveRoleState(role);
    window.dispatchEvent(new CustomEvent('metamate-rbac-change', { detail: role }));
    notify(`Active RBAC role switched to ${role}.`, 'info');
  };

  const handleResolveApproval = async (id: string, decision: 'Approved' | 'Rejected') => {
    if (activeRole === 'Viewer' || activeRole === 'Analyst') {
      notify(`Role "${activeRole}" cannot resolve human approval requests. Switch to Admin or Sales Manager.`, 'error');
      return;
    }
    setResolvingId(id);
    try {
      await phase3Api.resolveApproval(id, decision, `${state.settings.fullName} (${activeRole})`);
      notify(`Approval request ${decision.toLowerCase()}.`, 'success');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to resolve approval.', 'error');
    } finally {
      setResolvingId(null);
    }
  };

  const filteredLogs =
    originFilter === 'All'
      ? logs
      : logs.filter((l) => l.originType.toLowerCase() === originFilter.toLowerCase());

  const handleExportAudit = (format: 'PDF' | 'CSV') => {
    const payload = {
      reportType: 'Governance & Immutable Audit Log',
      title: 'MetaMate Human Decision Control & Audit Trail',
      generatedAt: new Date().toISOString(),
      dateRangeLabel: `Latest ${filteredLogs.length} Immutable Entries`,
      executiveSummary:
        'Append-only audit trail recording all AI recommendations, human verifications, approval decisions, and RBAC guardrail enforcement.',
      verifiedMetrics: [
        { label: 'Total Audit Records', value: String(logs.length) },
        { label: 'Pending Human Approvals', value: String(approvals.filter((a) => a.status === 'Pending').length) },
        { label: 'Active Workspace Role', value: activeRole },
        { label: 'Autonomous Commercial Authority', value: 'Disabled (Human Approval Required)' },
      ],
      tableHeaders: ['Timestamp', 'Actor', 'Role', 'Origin', 'Action', 'Outcome'],
      tableRows: filteredLogs.map((l) => [
        new Date(l.createdAt).toLocaleString(),
        l.actor,
        l.actorRole,
        l.originType,
        `${l.action} (${l.entityType}:${l.entityId})`,
        l.outcome,
      ]),
      aiRecommendations: [
        'Maintain Viewer or Analyst roles for read-only stakeholders and audit RBAC denials weekly.',
      ],
    };
    if (format === 'PDF') {
      exportReportToPdf(payload);
    } else {
      exportReportToCsv(payload);
    }
    notify(`Exported Audit Trail (${format}).`, 'success');
  };

  const pendingApprovals = approvals.filter((a) => a.status === 'Pending');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0A0A0A] tracking-tight">
            Human Decision Control & Audit Logs
          </h2>
          <p className="text-sm text-neutral-500 mt-0.5">
            Role-based access enforcement, mandatory human approval queues, and immutable append-only compliance logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:border-neutral-300 rounded-lg whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportAudit('PDF')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Audit PDF</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportAudit('CSV')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:bg-[#FAFAFA] rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Audit CSV</span>
          </button>
        </div>
      </div>

      {/* Mandatory Human Decision Control Policy */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <ShieldCheck className="w-4 h-4 text-[#FF6B1A]" />
          <h3 className="text-sm font-semibold text-[#0A0A0A]">
            Mandatory Human Decision Control Policy
          </h3>
        </div>
        <p className="text-xs text-neutral-600 mb-3">
          MetaMate operates strictly as an intelligent advisor and demonstration agent. The runtime enforces hard guardrails prohibiting autonomous execution of the following actions:
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {PROHIBITED_ACTIONS.map((item) => (
            <div
              key={item}
              className="flex items-start gap-2 p-2.5 rounded-lg bg-[#FAFAFA] border border-neutral-200 text-xs text-neutral-700"
            >
              <Lock className="w-3.5 h-3.5 text-[#0A0A0A] shrink-0 mt-0.5" />
              <span>{item}</span>
            </div>
          ))}
        </div>
      </div>

      {/* RBAC Role Switcher + Pending Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* RBAC Switcher */}
        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#FF6B1A]" />
              <h3 className="text-sm font-semibold text-[#0A0A0A]">
                Role-Based Access Control (RBAC)
              </h3>
            </div>
            <span className="text-xs font-mono font-semibold text-[#FF6B1A]">
              Active: {activeRole}
            </span>
          </div>
          <p className="text-xs text-neutral-500">
            Sent with every mutating API call via <code className="font-mono">x-metamate-role</code>. Server blocks unauthorized write operations and logs denials below.
          </p>
          <div className="space-y-2">
            {RBAC_ROLES.map((item) => {
              const selected = activeRole === item.role;
              return (
                <button
                  key={item.role}
                  type="button"
                  onClick={() => handleRoleSwitch(item.role)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    selected
                      ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                      : 'bg-[#FAFAFA] text-[#0A0A0A] border-neutral-200 hover:border-neutral-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">{item.role}</span>
                    {selected && <span className="text-[11px] font-mono text-[#FF6B1A]">Selected</span>}
                  </div>
                  <p className={`text-[11px] mt-0.5 ${selected ? 'text-neutral-300' : 'text-neutral-500'}`}>
                    {item.summary}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Pending Human Approvals */}
        <div className="bg-white border border-neutral-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Human Approval Queue</h3>
            <span className="text-xs font-mono text-neutral-500">
              {pendingApprovals.length} pending
            </span>
          </div>
          {pendingApprovals.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[#FAFAFA] border border-neutral-200 rounded-lg">
              <CheckCircle2 className="w-6 h-6 text-neutral-400 mb-2" />
              <p className="text-xs font-medium text-[#0A0A0A]">No pending approval requests</p>
              <p className="text-[11px] text-neutral-500 mt-1">
                When prospects ask for custom pricing, discounts, or contract commitments during a live meeting, MetaMate pauses and queues requests here.
              </p>
            </div>
          ) : (
            <div className="space-y-3 overflow-y-auto max-h-80">
              {pendingApprovals.map((req) => (
                <div
                  key={req.id}
                  className="p-3.5 rounded-lg bg-[#FAFAFA] border border-neutral-200 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#0A0A0A]">{req.category}</span>
                    <span className="font-mono text-[11px] text-[#FF6B1A]">{req.status}</span>
                  </div>
                  <p className="text-xs text-neutral-700">{req.summary}</p>
                  <p className="text-[11px] text-neutral-500">
                    Proposed safe response: {req.proposedResponse}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={resolvingId === req.id}
                      onClick={() => void handleResolveApproval(req.id, 'Approved')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-md"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={resolvingId === req.id}
                      onClick={() => void handleResolveApproval(req.id, 'Rejected')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:bg-neutral-100 rounded-md"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Immutable Audit Logs Table */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Immutable Audit Log</h3>
            <p className="text-xs text-neutral-500">
              Append-only ledger distinguishing verified human actions, AI recommendations, and system guardrails.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {['All', 'Human Verified', 'AI Recommendation', 'System Guardrail'].map((origin) => (
              <button
                key={origin}
                type="button"
                onClick={() => setOriginFilter(origin)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  originFilter === origin
                    ? 'bg-[#0A0A0A] text-white'
                    : 'bg-[#FAFAFA] text-neutral-600 border border-neutral-200 hover:text-[#0A0A0A]'
                }`}
              >
                {origin}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#FAFAFA] border-b border-neutral-200 text-neutral-500 uppercase text-[11px]">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-3">Actor & Role</th>
                <th className="py-3 px-3">Origin</th>
                <th className="py-3 px-3">Action</th>
                <th className="py-3 px-3">Entity</th>
                <th className="py-3 px-4 text-right">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[#FAFAFA]">
                  <td className="py-3 px-4 font-mono text-neutral-500 whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3 px-3">
                    <p className="font-semibold text-[#0A0A0A]">{log.actor}</p>
                    <p className="text-[11px] text-neutral-500">{log.actorRole}</p>
                  </td>
                  <td className="py-3 px-3 font-medium">
                    <span
                      className={
                        log.originType === 'AI Recommendation'
                          ? 'text-[#FF6B1A]'
                          : log.originType === 'System Guardrail'
                          ? 'text-neutral-700'
                          : 'text-[#0A0A0A]'
                      }
                    >
                      {log.originType}
                    </span>
                  </td>
                  <td className="py-3 px-3 font-mono text-[#0A0A0A]">{log.action}</td>
                  <td className="py-3 px-3 text-neutral-600">
                    {log.entityType} <span className="font-mono text-neutral-400">({log.entityId})</span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-semibold text-[#0A0A0A]">
                    {log.outcome}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
