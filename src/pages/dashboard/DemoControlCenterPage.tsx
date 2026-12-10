import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Globe,
  Lock,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  Volume2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { phase3Api } from '../../services/phase3Api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import type {
  CompanyProductRecord,
  DemoActionLogRecord,
  DemoAppRecord,
  DemoWorkflowRecord,
  DemoWorkflowStep,
} from '../../types/metamate';

export function DemoControlCenterPage() {
  const { state, notify } = useApp();
  const [apps, setApps] = useState<DemoAppRecord[]>([]);
  const [logs, setLogs] = useState<DemoActionLogRecord[]>([]);
  const [companies, setCompanies] = useState<CompanyProductRecord[]>([]);
  const [selectedAppId, setSelectedAppId] = useState<string>('');
  const [runningStepKey, setRunningStepKey] = useState<string | null>(null);
  const [narrateVoice, setNarrateVoice] = useState<boolean>(true);
  const [confirmStopOpen, setConfirmStopOpen] = useState<boolean>(false);

  // New demo app registration form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCompanyId, setNewCompanyId] = useState('co-cloudstack');
  const [newStartUrl, setNewStartUrl] = useState('');
  const [newLoginUrl, setNewLoginUrl] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [isSavingApp, setIsSavingApp] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [demoRes, compRes] = await Promise.all([
        phase3Api.listDemoApps(),
        phase3Api.listCompanies(),
      ]);
      setApps(demoRes.apps);
      setLogs(demoRes.logs);
      setCompanies(compRes.companies);
      if (!selectedAppId && demoRes.apps.length > 0) {
        setSelectedAppId(demoRes.apps[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load Demo Control Center.', 'error');
    }
  }, [notify, selectedAppId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedApp = apps.find((a) => a.id === selectedAppId) || apps[0] || null;

  const handleRegisterApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newStartUrl.trim()) {
      notify('Application name and HTTPS Start URL are required.', 'error');
      return;
    }
    setIsSavingApp(true);
    try {
      const res = await phase3Api.createDemoApp({
        name: newName.trim(),
        companyId: newCompanyId,
        startUrl: newStartUrl.trim(),
        loginUrl: newLoginUrl.trim(),
        username: newUsername.trim(),
        password: newPassword,
      });
      setApps(res.apps);
      setSelectedAppId(res.app.id);
      setNewName('');
      setNewStartUrl('');
      setNewLoginUrl('');
      setNewUsername('');
      setNewPassword('');
      setShowAddForm(false);
      notify(`Demo app "${res.app.name}" registered with AES-256-GCM encrypted credentials.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to register demo application.', 'error');
    } finally {
      setIsSavingApp(false);
    }
  };

  const runSingleStep = async (workflow: DemoWorkflowRecord, step: DemoWorkflowStep, stepIndex: number) => {
    if (!selectedApp) return;
    const key = `${workflow.id}-${stepIndex}`;
    setRunningStepKey(key);
    try {
      const res = await phase3Api.executeDemoStep({
        demoAppId: selectedApp.id,
        workflowId: workflow.id,
        stepIndex,
        actionType: step.actionType,
        targetLabel: step.targetLabel,
        targetUrl: step.targetUrl,
        voiceNarration: step.voiceNarration,
        meetingId: state.meetings[0]?.id,
      });
      setApps((prev) =>
        prev.map((a) => (a.id === res.app.id ? { ...a, ...res.app } : a))
      );
      setLogs((prev) => [res.actionLog, ...prev]);
      notify(`Executed step: ${step.targetLabel}`, 'success');

      if (narrateVoice && step.voiceNarration) {
        try {
          const tts = await phase3Api.synthesizeVoice({
            text: step.voiceNarration,
            voiceProfile: state.agent.voiceProfile,
            role: 'Product Specialist',
            language: state.agent.preferredLanguage,
          });
          const audio = new Audio(`data:${tts.mimeType};base64,${tts.audioBase64}`);
          await audio.play();
        } catch {
          // Non-fatal if browser blocks autoplay
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Demo step blocked by safety guardrail.', 'error');
      await loadData();
    } finally {
      setRunningStepKey(null);
    }
  };

  const handleEmergencyStop = async () => {
    setConfirmStopOpen(false);
    try {
      const res = await phase3Api.emergencyStopDemo();
      setApps(res.apps);
      await loadData();
      notify('Emergency Browser Stop executed across all demo applications.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Emergency stop failed.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-neutral-500">
            Autonomous Software Demonstration · Guardrailed Execution
          </p>
          <h2 className="text-xl font-bold text-[#0A0A0A] mt-0.5">Demo Control Center</h2>
          <p className="text-sm text-neutral-600 mt-1">
            Connect approved HTTPS demo applications, store encrypted sandbox credentials, execute guided workflows with
            natural voice explanation, and enforce domain allowlists.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Connect Demo App</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmStopOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-red-600 text-white hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Emergency Browser Stop</span>
          </button>
        </div>
      </div>

      {/* Add Demo App Form */}
      {showAddForm && (
        <form
          onSubmit={handleRegisterApp}
          className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Register Approved Demo Environment</h3>
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-500">
              <Lock className="w-3 h-3 text-[#FF6B1A]" />
              <span>Credentials encrypted server-side with AES-256-GCM</span>
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Demo Application Name</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Acme CRM Sandbox"
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Linked Product Knowledge</label>
              <select
                value={newCompanyId}
                onChange={(e) => setNewCompanyId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Approved HTTPS Start URL</label>
              <input
                type="url"
                required
                value={newStartUrl}
                onChange={(e) => setNewStartUrl(e.target.value)}
                placeholder="https://sandbox.company.com/app"
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Login URL (Optional)</label>
              <input
                type="url"
                value={newLoginUrl}
                onChange={(e) => setNewLoginUrl(e.target.value)}
                placeholder="https://sandbox.company.com/login"
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Sandbox Demo Username</label>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="demo@company.com"
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Sandbox Demo Password</label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Stored encrypted, never shown again"
                className="w-full px-3 py-2 text-sm bg-[#FAFAFA] border border-neutral-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3.5 py-2 text-xs font-medium text-neutral-600 hover:text-[#0A0A0A]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingApp}
              className="px-4 py-2 text-xs font-semibold bg-[#FF6B1A] text-white hover:bg-[#E55A0F] rounded-lg"
            >
              {isSavingApp ? 'Encrypting & Saving...' : 'Save Approved Demo App'}
            </button>
          </div>
        </form>
      )}

      {/* Main 12-Col Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Connected Demo Apps List */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Connected Demo Applications</h3>
            <div className="space-y-2.5">
              {apps.map((app) => {
                const active = selectedApp?.id === app.id;
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => setSelectedAppId(app.id)}
                    className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                      active
                        ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                        : 'bg-[#FAFAFA] text-[#0A0A0A] border-neutral-200 hover:border-neutral-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{app.name}</span>
                      <span
                        className={`text-[10px] font-mono shrink-0 ${
                          active ? 'text-[#FF6B1A]' : 'text-neutral-500'
                        }`}
                      >
                        {app.sessionStatus}
                      </span>
                    </div>
                    <p
                      className={`text-[11px] font-mono mt-1 truncate ${
                        active ? 'text-neutral-300' : 'text-neutral-500'
                      }`}
                    >
                      {app.approvedDomain}
                    </p>
                    <div
                      className={`flex items-center gap-3 mt-2 text-[11px] ${
                        active ? 'text-neutral-300' : 'text-neutral-600'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        {app.usernameMasked}
                      </span>
                      <span>· {app.workflows.length} workflow(s)</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Safety Architecture Card */}
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#0A0A0A]">
              <ShieldCheck className="w-4 h-4 text-[#FF6B1A]" />
              <span>Autonomous Demo Safety Rules</span>
            </div>
            <ul className="space-y-1.5 text-neutral-600">
              <li>• Strict HTTPS domain allowlist enforced server-side before every action.</li>
              <li>• Non-destructive policy blocks delete, purchase, wire, and billing actions automatically.</li>
              <li>• AES-256-GCM encrypted sandbox credentials never returned in API responses.</li>
              <li>
                • Full desktop Chromium window automation is also included in{' '}
                <code className="font-mono text-[#0A0A0A]">backend/app/phase3_demo_playwright.py</code> for local
                Playwright sessions.
              </li>
            </ul>
          </div>
        </div>

        {/* Active Demo Session & Workflows */}
        <div className="xl:col-span-8 space-y-6">
          {selectedApp && (
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-neutral-200">
                <div>
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-[#FF6B1A]" />
                    <h3 className="text-base font-semibold text-[#0A0A0A]">{selectedApp.name}</h3>
                  </div>
                  <p className="text-xs font-mono text-neutral-500 mt-1 break-all">
                    Current Page: {selectedApp.currentPageUrl}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <label className="inline-flex items-center gap-1.5 text-xs text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={narrateVoice}
                      onChange={(e) => setNarrateVoice(e.target.checked)}
                      className="accent-[#FF6B1A]"
                    />
                    <Volume2 className="w-3.5 h-3.5 text-neutral-500" />
                    <span>Narrate Steps (Gemini TTS)</span>
                  </label>
                  <a
                    href={selectedApp.startUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#FF6B1A] hover:underline whitespace-nowrap"
                  >
                    <span>Open App</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>

              {/* Workflows */}
              <div className="space-y-4">
                {selectedApp.workflows.map((wf) => (
                  <div key={wf.id} className="border border-neutral-200 rounded-xl p-4 bg-[#FAFAFA] space-y-3">
                    <div>
                      <h4 className="text-sm font-semibold text-[#0A0A0A]">{wf.name}</h4>
                      <p className="text-xs text-neutral-600 mt-0.5">{wf.description}</p>
                    </div>

                    <div className="space-y-2">
                      {wf.steps.map((step, idx) => {
                        const key = `${wf.id}-${idx}`;
                        const isRunning = runningStepKey === key;
                        return (
                          <div
                            key={key}
                            className="p-3 bg-white border border-neutral-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-mono text-[11px] font-semibold text-[#FF6B1A]">
                                  STEP {idx + 1} · {step.actionType.toUpperCase()}
                                </span>
                                <span className="font-semibold text-[#0A0A0A]">{step.targetLabel}</span>
                              </div>
                              <p className="text-xs text-neutral-600 leading-relaxed">{step.voiceNarration}</p>
                              <p className="text-[11px] font-mono text-neutral-400 truncate">{step.targetUrl}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => runSingleStep(wf, step, idx)}
                              disabled={Boolean(runningStepKey)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              <Play className="w-3.5 h-3.5 text-[#FF6B1A]" />
                              <span>{isRunning ? 'Executing...' : 'Run Step'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action History Audit Log */}
          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#FF6B1A]" />
                <h3 className="text-sm font-semibold text-[#0A0A0A]">Browser Automation Action History</h3>
              </div>
              <span className="text-xs font-mono text-neutral-500 tabular-nums">{logs.length} events</span>
            </div>

            {logs.length === 0 ? (
              <p className="text-xs text-neutral-500 py-4">
                No demo steps executed yet. Click <strong>Run Step</strong> on any workflow above to execute with
                domain allowlist verification and live narration.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 text-[11px] font-mono uppercase text-neutral-500">
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Target</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {logs.slice(0, 12).map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 pr-3 font-mono uppercase text-[11px] text-[#0A0A0A]">
                          {log.actionType}
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-[#0A0A0A]">{log.targetLabel}</p>
                          <p className="text-[11px] font-mono text-neutral-400 truncate max-w-xs">{log.targetUrl}</p>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              log.status === 'Executed'
                                ? 'text-green-700'
                                : log.status.includes('Blocked')
                                  ? 'text-red-600'
                                  : 'text-neutral-600'
                            }`}
                          >
                            {log.status === 'Executed' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <Square className="w-3 h-3" />
                            )}
                            <span>{log.status}</span>
                          </span>
                        </td>
                        <td className="py-2.5 font-mono text-[11px] text-neutral-500 whitespace-nowrap tabular-nums">
                          {new Date(log.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmStopOpen}
        title="Emergency Stop All Browser Automation?"
        description="Immediately terminates all autonomous demonstration workflows and marks every demo session as stopped."
        confirmLabel="Stop Browser Automation"
        destructive
        onCancel={() => setConfirmStopOpen(false)}
        onConfirm={handleEmergencyStop}
      />
    </div>
  );
}
