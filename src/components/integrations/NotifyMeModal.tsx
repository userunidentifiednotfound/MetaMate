import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  integrationsApi,
  type IntegrationWaitlistSubscription,
  type Phase3IntegrationRecord,
} from '../../services/integrationsApi';
import { IntegrationIcon } from './IntegrationIcon';

interface NotifyMeModalProps {
  integration: Phase3IntegrationRecord | null;
  defaultEmail: string;
  subscriptions: IntegrationWaitlistSubscription[];
  onClose: () => void;
  onSubscriptionChanged: (email: string) => Promise<void> | void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function NotifyMeModal({
  integration,
  defaultEmail,
  subscriptions,
  onClose,
  onSubscriptionChanged,
}: NotifyMeModalProps) {
  const [email, setEmail] = useState(defaultEmail);
  const [submitting, setSubmitting] = useState(false);
  const [unsubscribing, setUnsubscribing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedSub, setConfirmedSub] = useState<IntegrationWaitlistSubscription | null>(null);
  const [unsubscribedNotice, setUnsubscribedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!integration) return;
    setEmail(defaultEmail);
    setErrorMsg(null);
    setConfirmedSub(null);
    setUnsubscribedNotice(null);
    setSubmitting(false);
    setUnsubscribing(false);
  }, [integration, defaultEmail]);

  useEffect(() => {
    if (!integration) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting && !unsubscribing) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [integration, submitting, unsubscribing, onClose]);

  const normalizedEmail = email.trim().toLowerCase();

  const existingSubscription = useMemo(() => {
    if (!integration || !normalizedEmail) return null;
    return (
      subscriptions.find(
        (sub) =>
          sub.integrationId === integration.id &&
          sub.email.toLowerCase() === normalizedEmail &&
          sub.status === 'Subscribed'
      ) || null
    );
  }, [integration, normalizedEmail, subscriptions]);

  if (!integration) return null;

  const activeSubscription = confirmedSub || existingSubscription;

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setUnsubscribedNotice(null);

    const trimmed = email.trim().toLowerCase();
    if (!trimmed) {
      setErrorMsg('Please enter an email address to receive release notifications.');
      return;
    }
    if (!EMAIL_PATTERN.test(trimmed)) {
      setErrorMsg('Please enter a valid work or personal email address.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await integrationsApi.subscribePhase3(integration.id, trimmed);
      setConfirmedSub(res.subscription);
      await onSubscriptionChanged(res.subscription.email);
    } catch (err) {
      setConfirmedSub(null);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to save your notification request. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnsubscribe = async () => {
    if (!activeSubscription) return;
    setErrorMsg(null);
    setUnsubscribing(true);
    try {
      await integrationsApi.unsubscribePhase3({
        id: activeSubscription.id,
        integrationId: integration.id,
        email: activeSubscription.email,
      });
      const removedEmail = activeSubscription.email;
      setConfirmedSub(null);
      setUnsubscribedNotice(`Notification alerts removed for ${removedEmail}.`);
      await onSubscriptionChanged(removedEmail);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to unsubscribe right now. Please try again.'
      );
    } finally {
      setUnsubscribing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notify-modal-title"
      onClick={() => {
        if (!submitting && !unsubscribing) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white border border-neutral-200 rounded-xl shadow-xl overflow-hidden transition-all duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-4 border-b border-neutral-200">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg border border-neutral-200 bg-[#FAFAFA] flex items-center justify-center text-[#0A0A0A] shrink-0">
              <IntegrationIcon id={integration.id} className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                {integration.category} · <span className="text-[#FF6B1A]">{integration.phaseLabel}</span>
              </p>
              <h3
                id="notify-modal-title"
                className="text-base font-bold text-[#0A0A0A] truncate"
              >
                {integration.name}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting || unsubscribing}
            aria-label="Close notification modal"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-[#0A0A0A] hover:bg-neutral-100 transition-colors disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          <p className="text-xs text-neutral-600 leading-relaxed">
            Register to receive a release notification when {integration.name} launches in Phase 3.
            Early-access alerts are stored in the MetaMate database and never initiate fake OAuth
            connections.
          </p>

          {/* Planned Scope Preview */}
          <div className="p-3 bg-[#FAFAFA] border border-neutral-200 rounded-lg space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0A0A0A]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF6B1A]" />
              <span>{integration.authMethod}</span>
            </div>
            <p className="text-[11px] text-neutral-500 font-mono break-all">
              Minimum scopes: {integration.minimumOAuthScopes.join(', ')}
            </p>
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Unsubscribed Notice */}
          {unsubscribedNotice && !activeSubscription && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-700">
              <CheckCircle2 className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
              <span>{unsubscribedNotice}</span>
            </div>
          )}

          {/* Active Registered Confirmation */}
          {activeSubscription ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-neutral-200 bg-[#FAFAFA] space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#0A0A0A]">
                  <CheckCircle2 className="w-4 h-4 text-[#FF6B1A] shrink-0" />
                  <span>
                    {confirmedSub
                      ? 'Notification registration confirmed'
                      : 'Notification already registered'}
                  </span>
                </div>
                <p className="text-xs text-neutral-600">
                  We have saved your release alert for{' '}
                  <span className="font-semibold text-[#0A0A0A]">{activeSubscription.email}</span>{' '}
                  for <span className="font-semibold text-[#0A0A0A]">{integration.name}</span>.
                </p>
                <p className="text-[11px] text-neutral-500 tabular-nums">
                  Status: {activeSubscription.status} · Registered{' '}
                  {new Date(activeSubscription.createdAt).toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="notify-email-check"
                  className="block text-xs font-semibold text-[#0A0A0A]"
                >
                  Check or register another email
                </label>
                <input
                  id="notify-email-check"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setConfirmedSub(null);
                    setErrorMsg(null);
                  }}
                  placeholder="name@company.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-200 rounded-lg text-[#0A0A0A] placeholder:text-neutral-400 focus:outline-none focus:border-[#0A0A0A] transition-colors"
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleUnsubscribe}
                  disabled={unsubscribing}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-lg border border-neutral-300 bg-white text-neutral-700 hover:border-[#0A0A0A] hover:text-[#0A0A0A] transition-colors disabled:opacity-50"
                >
                  {unsubscribing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5 text-[#FF6B1A]" />
                  )}
                  <span>{unsubscribing ? 'Unsubscribing...' : 'Unsubscribe'}</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-neutral-800 transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubscribe} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="notify-email-input"
                  className="block text-xs font-semibold text-[#0A0A0A]"
                >
                  Notification Email Address
                </label>
                <input
                  id="notify-email-input"
                  type="email"
                  autoFocus
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="you@company.com"
                  disabled={submitting}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-200 rounded-lg text-[#0A0A0A] placeholder:text-neutral-400 focus:outline-none focus:border-[#0A0A0A] transition-colors disabled:bg-neutral-50"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="px-4 py-2.5 text-xs font-semibold rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:border-[#0A0A0A] hover:text-[#0A0A0A] transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-[#FF6B1A] transition-colors disabled:opacity-60"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Registering...</span>
                    </>
                  ) : (
                    <>
                      <Bell className="w-3.5 h-3.5" />
                      <span>Confirm Notification</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
