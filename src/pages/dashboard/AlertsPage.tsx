import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  RefreshCw,
  SlidersHorizontal,
  ShieldAlert,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  phase4Api,
  type AlertRecord,
  type AlertRuleRecord,
} from '../../services/phase4Api';

export function AlertsPage() {
  const { state, notify } = useApp();
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [rules, setRules] = useState<AlertRuleRecord[]>([]);
  const [severityFilter, setSeverityFilter] = useState<string>('All');
  const [loading, setLoading] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const data = await phase4Api.listAlerts();
      setAlerts(data.alerts);
      setRules(data.rules);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load alerts.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleAlertAction = async (id: string, status: 'Acknowledged' | 'Resolved') => {
    setBusyId(id);
    try {
      const { alert } = await phase4Api.updateAlertStatus(id, status, state.settings.fullName);
      setAlerts((prev) => prev.map((a) => (a.id === id ? alert : a)));
      notify(`Alert marked as ${status}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update alert status.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRule = async (rule: AlertRuleRecord) => {
    setBusyId(rule.id);
    try {
      const res = await phase4Api.updateAlertRule(rule.id, {
        enabled: !rule.enabled,
        actor: state.settings.fullName,
      });
      setRules(res.rules);
      notify(`${rule.label} ${!rule.enabled ? 'enabled' : 'paused'}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update alert rule.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleThresholdUpdate = async (rule: AlertRuleRecord, nextThreshold: number) => {
    if (Number.isNaN(nextThreshold) || nextThreshold < 0) return;
    setBusyId(rule.id);
    try {
      const res = await phase4Api.updateAlertRule(rule.id, {
        thresholdValue: nextThreshold,
        actor: state.settings.fullName,
      });
      setRules(res.rules);
      notify(`Updated threshold for ${rule.label}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Threshold update failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const filteredAlerts =
    severityFilter === 'All'
      ? alerts
      : alerts.filter((a) => a.severity.toLowerCase() === severityFilter.toLowerCase());

  const unreadCount = alerts.filter((a) => a.status === 'Unread').length;
  const humanRequiredCount = alerts.filter(
    (a) => a.requiresHumanAction && a.status !== 'Resolved'
  ).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#0A0A0A] tracking-tight">
            Alerts & Opportunity Detection
          </h2>
          <p className="text-sm text-neutral-500 mt-0.5">
            Real-time buying signals, proposal requests, agent escalations, and configurable detection rules.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:border-neutral-300 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Feed</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Unread Alerts</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#FF6B1A] mt-1">
            {unreadCount}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Requires Human Review</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#0A0A0A] mt-1">
            {humanRequiredCount}
          </p>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <p className="text-xs text-neutral-500">Active Detection Rules</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#0A0A0A] mt-1">
            {rules.filter((r) => r.enabled).length} / {rules.length}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Alert Feed */}
        <div className="lg:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {['All', 'Critical', 'High', 'Medium'].map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    severityFilter === sev
                      ? 'bg-[#0A0A0A] text-white'
                      : 'bg-white text-neutral-600 border border-neutral-200 hover:text-[#0A0A0A]'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono text-neutral-500">
              {filteredAlerts.length} alerts
            </span>
          </div>

          <div className="space-y-3">
            {filteredAlerts.length === 0 ? (
              <div className="bg-white border border-neutral-200 rounded-xl p-8 text-center text-sm text-neutral-500">
                No alerts match the selected severity filter.
              </div>
            ) : (
              filteredAlerts.map((alert) => {
                const isResolved = alert.status === 'Resolved';
                return (
                  <div
                    key={alert.id}
                    className={`bg-white border border-neutral-200 rounded-xl p-5 transition-opacity ${
                      isResolved ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`font-semibold uppercase tracking-wider font-mono text-[11px] ${
                              alert.severity === 'Critical' || alert.severity === 'High'
                                ? 'text-[#FF6B1A]'
                                : 'text-neutral-600'
                            }`}
                          >
                            {alert.severity}
                          </span>
                          <span className="text-neutral-300">·</span>
                          <span className="text-neutral-600 font-medium">{alert.category}</span>
                          <span className="text-neutral-300">·</span>
                          <span className="text-neutral-500 font-mono">{alert.status}</span>
                          {alert.requiresHumanAction && (
                            <>
                              <span className="text-neutral-300">·</span>
                              <span className="inline-flex items-center gap-1 text-[#0A0A0A] font-semibold">
                                <ShieldAlert className="w-3 h-3 text-[#FF6B1A]" />
                                Human Action Required
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="text-sm font-semibold text-[#0A0A0A]">{alert.title}</h3>
                        <p className="text-xs text-neutral-600 leading-relaxed">{alert.message}</p>
                        <p className="text-[11px] font-mono text-neutral-400">
                          Entity: {alert.entityType} ({alert.entityId}) ·{' '}
                          {new Date(alert.createdAt).toLocaleString()}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {alert.status === 'Unread' && (
                          <button
                            type="button"
                            disabled={busyId === alert.id}
                            onClick={() => void handleAlertAction(alert.id, 'Acknowledged')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#0A0A0A] bg-[#FAFAFA] hover:bg-neutral-100 border border-neutral-200 rounded-lg whitespace-nowrap shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Acknowledge</span>
                          </button>
                        )}
                        {alert.status !== 'Resolved' && (
                          <button
                            type="button"
                            disabled={busyId === alert.id}
                            onClick={() => void handleAlertAction(alert.id, 'Resolved')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg whitespace-nowrap shrink-0"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            <span>Resolve</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Configurable Alert Rules Panel */}
        <div className="bg-white border border-neutral-200 rounded-xl p-5 h-fit">
          <div className="flex items-center gap-2 mb-1">
            <SlidersHorizontal className="w-4 h-4 text-[#FF6B1A]" />
            <h3 className="text-sm font-semibold text-[#0A0A0A]">Configurable Alert Rules</h3>
          </div>
          <p className="text-xs text-neutral-500 mb-4">
            Enable or adjust thresholds for automated opportunity and reliability alerts.
          </p>

          <div className="space-y-3">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className="p-3.5 rounded-lg border border-neutral-200 bg-[#FAFAFA] space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#0A0A0A]">{rule.label}</p>
                    <p className="text-[11px] text-neutral-500 mt-0.5">{rule.description}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === rule.id}
                    onClick={() => void handleToggleRule(rule)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors ${
                      rule.enabled
                        ? 'bg-[#0A0A0A] text-white'
                        : 'bg-white text-neutral-500 border border-neutral-200'
                    }`}
                  >
                    {rule.enabled ? 'Active' : 'Paused'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-neutral-200/80 text-[11px]">
                  <span className="text-neutral-500 font-mono">Severity: {rule.severity}</span>
                  <label className="inline-flex items-center gap-1.5 text-neutral-600">
                    <span>Threshold:</span>
                    <input
                      type="number"
                      defaultValue={rule.thresholdValue}
                      min={0}
                      onBlur={(e) => {
                        const val = Number(e.target.value);
                        if (val !== rule.thresholdValue) {
                          void handleThresholdUpdate(rule, val);
                        }
                      }}
                      className="w-14 px-1.5 py-0.5 text-right font-mono bg-white border border-neutral-200 rounded text-[#0A0A0A]"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 pt-3 border-t border-neutral-200 flex items-center gap-2 text-[11px] text-neutral-500">
            <Bell className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            <span>Viewer role is read-only; Admin or Sales Manager role required to modify rules.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
