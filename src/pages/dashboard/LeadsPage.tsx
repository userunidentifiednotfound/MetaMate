import React, { useEffect, useState } from 'react';
import {
  Search,
  Plus,
  X,
  Building2,
  Globe,
  Check,
  Mail,
  Sparkles,
  Loader2,
  ShieldCheck,
  Download,
  Calendar,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  PHASE4_LEAD_STAGES,
  phase4Api,
  type CrmLeadRecord,
  type Phase4LeadStage,
} from '../../services/phase4Api';
import { exportReportInFormat } from '../../utils/reportExporter';

export function LeadsPage() {
  const { state, notify } = useApp();
  const [leads, setLeads] = useState<CrmLeadRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<'All' | Phase4LeadStage>('All');
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');
  const [showAddForm, setShowAddForm] = useState(false);

  // Action busy states
  const [savingPatch, setSavingPatch] = useState(false);
  const [draftingEmail, setDraftingEmail] = useState(false);
  const [approvingEmail, setApprovingEmail] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Add lead form state
  const [contactName, setContactName] = useState('');
  const [contactRole, setContactRole] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [industry, setIndustry] = useState('B2B SaaS');
  const [website, setWebsite] = useState('');
  const [assignedRep, setAssignedRep] = useState('Maya Lin');
  const [stage, setStage] = useState<Phase4LeadStage>('New');
  const [score, setScore] = useState(78);
  const [requirementText, setRequirementText] = useState('');
  const [productInterestText, setProductInterestText] = useState('');
  const [formError, setFormError] = useState('');

  const loadLeads = async () => {
    setLoading(true);
    try {
      const res = await phase4Api.listLeads();
      setLeads(res.leads);
      if (res.leads.length > 0 && !selectedLeadId) {
        setSelectedLeadId(res.leads[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load leads.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLeads();
  }, []);

  const filteredLeads = leads.filter((lead) => {
    const matchesStage = stageFilter === 'All' || lead.stage === stageFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      lead.companyName.toLowerCase().includes(q) ||
      lead.contactName.toLowerCase().includes(q) ||
      lead.industry.toLowerCase().includes(q) ||
      lead.assignedRep.toLowerCase().includes(q);
    return matchesStage && matchesSearch;
  });

  const selectedLead =
    filteredLeads.find((l) => l.id === selectedLeadId) ??
    filteredLeads[0] ??
    leads[0] ??
    null;

  const handleAddLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim() || !contactName.trim()) {
      setFormError('Company name and primary contact name are required.');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError('Enter a valid email address.');
      return;
    }

    const reqs = requirementText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const products = productInterestText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const { lead } = await phase4Api.createLead({
        companyName: company.trim(),
        contactName: contactName.trim(),
        contactRole: contactRole.trim() || 'Decision Maker',
        contactEmail: email.trim(),
        industry: industry.trim() || 'Enterprise Software',
        website: website.trim(),
        requirements: reqs.length > 0 ? reqs : ['Autonomous product demonstration evaluation'],
        productInterests: products.length > 0 ? products : ['MetaMate Autonomous Demo Agent'],
        qualificationScore: Math.min(100, Math.max(0, Number(score) || 75)),
        stage,
        assignedRep: assignedRep.trim() || 'Maya Lin',
        followUpDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
        recommendedAction: 'Schedule product discovery & live demonstration walkthrough',
        actor: state.settings.fullName,
      });
      setLeads((prev) => [lead, ...prev]);
      setSelectedLeadId(lead.id);
      setContactName('');
      setContactRole('');
      setEmail('');
      setCompany('');
      setWebsite('');
      setRequirementText('');
      setProductInterestText('');
      setFormError('');
      setShowAddForm(false);
      notify(`Added ${lead.companyName} to the centralized CRM pipeline.`, 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save prospect.');
    }
  };

  const handleUpdateLeadField = async (
    leadId: string,
    patch: Partial<{ stage: Phase4LeadStage; assignedRep: string; followUpDate: string }>
  ) => {
    setSavingPatch(true);
    try {
      const { lead } = await phase4Api.updateLead(leadId, {
        ...patch,
        actor: state.settings.fullName,
      });
      setLeads((prev) => prev.map((l) => (l.id === leadId ? lead : l)));
      notify(`Updated ${lead.companyName} (${lead.stage}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lead update blocked.', 'error');
    } finally {
      setSavingPatch(false);
    }
  };

  const handleDraftEmail = async (leadId: string) => {
    setDraftingEmail(true);
    try {
      const { lead } = await phase4Api.draftFollowUpEmail(leadId);
      setLeads((prev) => prev.map((l) => (l.id === leadId ? lead : l)));
      notify('Generated follow-up email draft. Human approval is required before sending.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Email drafting failed.', 'error');
    } finally {
      setDraftingEmail(false);
    }
  };

  const handleApproveDraft = async (leadId: string) => {
    setApprovingEmail(true);
    try {
      const { lead } = await phase4Api.approveLeadEmail(leadId, state.settings.fullName);
      setLeads((prev) => prev.map((l) => (l.id === leadId ? lead : l)));
      notify('Follow-up draft approved for human review & manual send.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Approval blocked by RBAC.', 'error');
    } finally {
      setApprovingEmail(false);
    }
  };

  const handleExportLeads = async (format: 'PDF' | 'Excel' | 'CSV') => {
    setExporting(true);
    try {
      const { payload } = await phase4Api.compileReport('Lead Analysis Report', {
        dateRangeLabel: stageFilter === 'All' ? 'All 9 Stages' : `Stage: ${stageFilter}`,
      });
      exportReportInFormat(payload, format);
      notify(`Exported Lead Analysis Report (${format}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#0A0A0A]">
            Lead Intelligence &amp; Follow-Up Pipeline
          </h2>
          <p className="text-sm text-neutral-600 mt-1">
            Centralized 9-stage pipeline with verified meeting history, product interest tracking, and human-approved Gemini follow-up drafts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportLeads('PDF')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:border-[#0A0A0A] rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportLeads('Excel')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0A0A0A] bg-white border border-neutral-200 hover:border-[#0A0A0A] rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showAddForm ? 'Close Form' : 'Add Prospect'}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Add Lead Form */}
      {showAddForm && (
        <div className="bg-white border border-neutral-200 rounded-xl p-6">
          <h3 className="text-base font-bold text-[#0A0A0A] mb-4">Add New Prospect to SQLite CRM</h3>
          <form onSubmit={handleAddLead} className="space-y-4" noValidate>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Company</label>
                <input
                  type="text"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Vanguard Cloud"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">
                  Contact Name
                </label>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Samir Shah"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">
                  Contact Role
                </label>
                <input
                  type="text"
                  value={contactRole}
                  onChange={(e) => setContactRole(e.target.value)}
                  placeholder="VP of Sales"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Work Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="samir@vanguard.io"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Industry</label>
                <input
                  type="text"
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Stage</label>
                <select
                  value={stage}
                  onChange={(e) => setStage(e.target.value as Phase4LeadStage)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                >
                  {PHASE4_LEAD_STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">
                  Qualification Score
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={score}
                  onChange={(e) => setScore(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Website</label>
                <input
                  type="url"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://vanguard.io"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">
                  Assigned Sales Rep
                </label>
                <input
                  type="text"
                  value={assignedRep}
                  onChange={(e) => setAssignedRep(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">
                  Product Interests (comma-separated)
                </label>
                <input
                  type="text"
                  value={productInterestText}
                  onChange={(e) => setProductInterestText(e.target.value)}
                  placeholder="Autonomous Demo Engine, Live Screen Vision"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">
                Captured Requirements (comma-separated)
              </label>
              <input
                type="text"
                value={requirementText}
                onChange={(e) => setRequirementText(e.target.value)}
                placeholder="Salesforce CRM sync, Multi-region demo coverage, SOC 2 documentation"
                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
              />
            </div>

            {formError && <p className="text-xs text-red-600">{formError}</p>}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-4 py-2 text-xs font-medium text-neutral-600 hover:text-[#0A0A0A]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors"
              >
                Save Prospect
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Search & 9-Stage Filter Strip */}
      <div className="space-y-3">
        <div className="relative max-w-md w-full">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search company, contact, industry, or assigned rep..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['All', ...PHASE4_LEAD_STAGES] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStageFilter(st)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                stageFilter === st
                  ? 'bg-[#0A0A0A] text-white'
                  : 'bg-white text-neutral-600 border border-neutral-200 hover:text-[#0A0A0A]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Master-Detail Lead Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Lead List */}
        <div className="lg:col-span-6 bg-white border border-neutral-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-sm text-neutral-500">Loading pipeline...</div>
          ) : filteredLeads.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-semibold text-[#0A0A0A]">No prospects match this stage</p>
              <p className="text-xs text-neutral-500 mt-1">
                Select another pipeline stage or add a new prospect.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 bg-[#FAFAFA] text-[11px] font-semibold uppercase text-neutral-500">
                    <th className="py-3 px-4">Company &amp; Contact</th>
                    <th className="py-3 px-3 text-right">Score</th>
                    <th className="py-3 px-4 text-right">Stage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 text-sm">
                  {filteredLeads.map((lead) => {
                    const isSelected = selectedLead?.id === lead.id;
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => setSelectedLeadId(lead.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#FFF4ED]' : 'hover:bg-[#FAFAFA]'
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-[#0A0A0A]">{lead.companyName}</p>
                          <p className="text-xs text-neutral-500 mt-0.5">
                            {lead.contactName} · {lead.assignedRep}
                          </p>
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono font-bold text-[#0A0A0A] tabular-nums whitespace-nowrap">
                          {lead.qualificationScore}/100
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <span
                            className={`text-xs font-semibold ${
                              lead.stage === 'Won'
                                ? 'text-green-700'
                                : lead.stage === 'Negotiation' || lead.stage === 'Proposal Pending'
                                ? 'text-[#FF6B1A]'
                                : lead.stage === 'Lost'
                                ? 'text-neutral-400'
                                : 'text-[#0A0A0A]'
                            }`}
                          >
                            {lead.stage}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Lead Detail Inspector & Follow-Up Automation */}
        <div className="lg:col-span-6 bg-white border border-neutral-200 rounded-xl p-6">
          {!selectedLead ? (
            <p className="text-sm text-neutral-500">Select a lead to inspect full details.</p>
          ) : (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-neutral-200">
                <div>
                  <h3 className="text-lg font-bold text-[#0A0A0A]">{selectedLead.companyName}</h3>
                  <p className="text-xs text-neutral-600 mt-0.5">
                    {selectedLead.contactName} · {selectedLead.contactRole}
                  </p>
                  <p className="text-xs font-mono text-neutral-500 mt-1">
                    {selectedLead.contactEmail || 'Email not disclosed'}
                  </p>
                </div>
                <span className="font-mono text-sm font-bold text-[#FF6B1A] tabular-nums shrink-0">
                  {selectedLead.qualificationScore}/100
                </span>
              </div>

              {/* Editable Stage, Assigned Rep, Follow-Up Date */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-neutral-600 mb-1">Pipeline Stage</label>
                  <select
                    disabled={savingPatch}
                    value={selectedLead.stage}
                    onChange={(e) =>
                      void handleUpdateLeadField(selectedLead.id, {
                        stage: e.target.value as Phase4LeadStage,
                      })
                    }
                    className="w-full px-2.5 py-2 bg-[#FAFAFA] border border-neutral-200 rounded-lg font-medium text-[#0A0A0A]"
                  >
                    {PHASE4_LEAD_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-neutral-600 mb-1">Assigned Rep</label>
                  <input
                    type="text"
                    defaultValue={selectedLead.assignedRep}
                    key={`${selectedLead.id}-rep`}
                    onBlur={(e) => {
                      const val = e.target.value.trim();
                      if (val && val !== selectedLead.assignedRep) {
                        void handleUpdateLeadField(selectedLead.id, { assignedRep: val });
                      }
                    }}
                    className="w-full px-2.5 py-2 bg-[#FAFAFA] border border-neutral-200 rounded-lg text-[#0A0A0A]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-600 mb-1">Follow-Up Date</label>
                  <input
                    type="date"
                    value={selectedLead.followUpDate || ''}
                    onChange={(e) =>
                      void handleUpdateLeadField(selectedLead.id, { followUpDate: e.target.value })
                    }
                    className="w-full px-2.5 py-2 bg-[#FAFAFA] border border-neutral-200 rounded-lg font-mono text-[#0A0A0A]"
                  />
                </div>
              </div>

              {/* Company & Commercial Disclosure Info */}
              <div className="grid grid-cols-2 gap-4 text-xs py-3.5 border-y border-neutral-200">
                <div>
                  <p className="text-neutral-500 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Industry &amp; Website</span>
                  </p>
                  <p className="font-semibold text-[#0A0A0A] mt-1">{selectedLead.industry}</p>
                  <p className="text-neutral-600 truncate">{selectedLead.website || 'Not provided'}</p>
                </div>
                <div>
                  <p className="text-neutral-500 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5" />
                    <span>Disclosed Budget / Value</span>
                  </p>
                  <p className="font-semibold text-[#0A0A0A] mt-1">
                    Budget: {selectedLead.disclosedBudget}
                  </p>
                  <p className="text-neutral-600">Deal Value: {selectedLead.disclosedDealValue}</p>
                </div>
              </div>

              {/* Product Interests & Requirements */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <h4 className="font-semibold text-neutral-500 mb-2">Captured Requirements</h4>
                  <ul className="space-y-1.5 text-[#0A0A0A]">
                    {selectedLead.requirements.map((req, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Check className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5" />
                        <span>{req}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="font-semibold text-neutral-500 mb-2">Product Interests</h4>
                  <ul className="space-y-1.5 text-[#0A0A0A]">
                    {selectedLead.productInterests.map((prod, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Check className="w-3.5 h-3.5 text-[#0A0A0A] shrink-0 mt-0.5" />
                        <span>{prod}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Meeting History */}
              {selectedLead.meetingHistory.length > 0 && (
                <div className="text-xs">
                  <h4 className="font-semibold text-neutral-500 mb-2 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Recorded Meeting History</span>
                  </h4>
                  <div className="space-y-1.5">
                    {selectedLead.meetingHistory.map((mh, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#FAFAFA] border border-neutral-200"
                      >
                        <span className="font-medium text-[#0A0A0A] truncate">{mh.title}</span>
                        <span className="font-mono text-[11px] text-neutral-500 shrink-0">
                          {mh.date} · {mh.outcome}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recommended Next Action */}
              <div className="p-3.5 rounded-lg bg-[#FAFAFA] border border-neutral-200 text-xs">
                <p className="font-semibold text-neutral-500 mb-1">Recommended Next Action</p>
                <p className="text-[#0A0A0A]">{selectedLead.recommendedAction}</p>
              </div>

              {/* Gemini Personalized Follow-Up Email Draft (Strictly Human-Approved) */}
              <div className="border border-neutral-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Mail className="w-4 h-4 text-[#FF6B1A]" />
                    <h4 className="text-xs font-bold text-[#0A0A0A]">
                      Personalized Follow-Up Email Draft
                    </h4>
                  </div>
                  <button
                    type="button"
                    disabled={draftingEmail}
                    onClick={() => void handleDraftEmail(selectedLead.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {draftingEmail ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{draftingEmail ? 'Drafting...' : 'Draft with Gemini'}</span>
                  </button>
                </div>

                {selectedLead.draftEmail ? (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FAFAFA] border border-neutral-200">
                      <span className="font-semibold text-[#0A0A0A]">
                        Status: {selectedLead.draftEmail.status}
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        Draft only — MetaMate never auto-sends emails
                      </span>
                    </div>

                    <div className="p-3.5 rounded-lg bg-[#FAFAFA] border border-neutral-200 space-y-2">
                      <p className="font-semibold text-[#0A0A0A]">
                        Subject: {selectedLead.draftEmail.subject}
                      </p>
                      <p className="text-neutral-700 whitespace-pre-line leading-relaxed">
                        {selectedLead.draftEmail.body}
                      </p>
                    </div>

                    {selectedLead.draftEmail.status !== 'Approved for Manual Send' && (
                      <button
                        type="button"
                        disabled={approvingEmail}
                        onClick={() => void handleApproveDraft(selectedLead.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-[#FF6B1A]" />
                        <span>
                          {approvingEmail ? 'Approving...' : 'Approve Draft for Manual Send'}
                        </span>
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-neutral-500">
                    Click &quot;Draft with Gemini&quot; to generate a grounded follow-up email based on verified requirements and meeting history.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

