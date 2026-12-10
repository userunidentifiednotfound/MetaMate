import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Clock, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import type { IntegrationItem } from '../../types/metamate';

export function IntegrationsPage() {
  const navigate = useNavigate();
  const {
    state,
    googleUser,
    calendarSyncing,
    connectGoogleCalendarFlow,
    toggleIntegrationWaitlist,
  } = useApp();
  const [categoryFilter, setCategoryFilter] = useState<'All' | IntegrationItem['category']>('All');

  const filtered =
    categoryFilter === 'All'
      ? state.integrations
      : state.integrations.filter((item) => item.category === categoryFilter);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">Integrations</h2>
          <p className="text-sm text-neutral-600 mt-1">
            Google Calendar OAuth and Google Meet automation are active in Phase 2. CRM and
            knowledge connectors are planned for Phase 3.
          </p>
        </div>
        <span className="text-xs font-medium text-neutral-500 whitespace-nowrap">
          Google Calendar: {googleUser ? `Connected (${googleUser.email})` : 'Ready to connect'}
        </span>
      </div>

      {/* Category Filter */}
      <div className="inline-flex items-center gap-1 p-1 bg-white border border-neutral-200 rounded-lg overflow-x-auto max-w-full">
        {(['All', 'Calendar', 'Conferencing', 'CRM', 'Messaging', 'Knowledge'] as const).map(
          (cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                categoryFilter === cat
                  ? 'bg-[#0A0A0A] text-white'
                  : 'text-neutral-600 hover:text-[#0A0A0A]'
              }`}
            >
              {cat}
            </button>
          )
        )}
      </div>

      {/* Integration Catalog Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filtered.map((item) => {
          const isGoogleCal = item.id === 'int-gcal';
          const isGoogleMeet = item.id === 'int-gmeet';

          return (
            <div
              key={item.id}
              className="bg-white border border-neutral-200 rounded-xl p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-medium text-neutral-500">{item.category}</span>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold ${
                      isGoogleCal
                        ? 'text-green-700'
                        : isGoogleMeet
                        ? 'text-[#0A0A0A]'
                        : 'text-[#FF6B1A]'
                    }`}
                  >
                    {isGoogleCal ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>{item.phaseLabel}</span>
                  </span>
                </div>
                <h3 className="text-base font-bold text-[#0A0A0A] mb-2">{item.name}</h3>
                <p className="text-xs text-neutral-600 leading-relaxed mb-6">{item.description}</p>
              </div>

              {isGoogleCal ? (
                googleUser ? (
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard/meetings')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#0A0A0A] text-white hover:bg-neutral-800 transition-colors"
                  >
                    <span>Manage Calendar Sync</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <GoogleSignInButton
                    onClick={connectGoogleCalendarFlow}
                    loading={calendarSyncing}
                    label="Connect Google Calendar"
                    className="w-full text-xs py-2"
                  />
                )
              ) : isGoogleMeet ? (
                <button
                  type="button"
                  onClick={() => navigate('/dashboard/meetings')}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-lg border border-[#0A0A0A] bg-[#FAFAFA] text-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white transition-colors"
                >
                  <span>Open Meeting Scheduler</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => toggleIntegrationWaitlist(item.id)}
                  className={`w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-lg border transition-colors ${
                    item.waitlistRequested
                      ? 'bg-[#FAFAFA] text-[#0A0A0A] border-[#0A0A0A]'
                      : 'bg-[#0A0A0A] text-white border-[#0A0A0A] hover:bg-neutral-800'
                  }`}
                >
                  {item.waitlistRequested ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#FF6B1A]" />
                      <span>Early Access Requested</span>
                    </>
                  ) : (
                    <span>Notify Me for Phase 3</span>
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
