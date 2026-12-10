import React, { useEffect, useState } from 'react';
import { X, CheckCircle2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { SalesInquiry } from '../types/metamate';

interface ContactSalesModalProps {
  open: boolean;
  initialPlan?: SalesInquiry['plan'];
  onClose: () => void;
}

export function ContactSalesModal({
  open,
  initialPlan = 'Professional',
  onClose,
}: ContactSalesModalProps) {
  const { submitSalesInquiry } = useApp();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [teamSize, setTeamSize] = useState('25–100');
  const [plan, setPlan] = useState<SalesInquiry['plan']>(initialPlan);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setPlan(initialPlan);
    if (open) {
      setSubmitted(false);
      setErrors({});
    }
  }, [initialPlan, open]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!name.trim()) nextErrors.name = 'Please enter your full name.';
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      nextErrors.email = 'Please enter a valid work email.';
    }
    if (!company.trim()) nextErrors.company = 'Please enter your company name.';

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    submitSalesInquiry({
      name: name.trim(),
      email: email.trim(),
      company: company.trim(),
      teamSize,
      plan,
      notes: notes.trim(),
    });
    setSubmitted(true);
    setName('');
    setEmail('');
    setCompany('');
    setNotes('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="contact-sales-title"
    >
      <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-lg p-6 md:p-8 shadow-xl relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute top-5 right-5 text-neutral-500 hover:text-[#0A0A0A] p-1.5 rounded-md hover:bg-neutral-100 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {submitted ? (
          <div className="py-6 text-center">
            <div className="w-11 h-11 rounded-lg bg-[#FFF4ED] text-[#FF6B1A] flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-[#0A0A0A] mb-2">
              Sales Request Confirmed
            </h3>
            <p className="text-sm text-neutral-600 max-w-sm mx-auto mb-6">
              Our enterprise team has logged your inquiry for the {plan} tier and will respond within one business day.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 bg-[#0A0A0A] text-white text-sm font-semibold rounded-lg hover:bg-neutral-800 transition-colors"
            >
              Return to MetaMate
            </button>
          </div>
        ) : (
          <>
            <p className="text-xs font-medium text-[#FF6B1A] mb-1.5">Enterprise Sales</p>
            <h2
              id="contact-sales-title"
              className="text-2xl font-bold tracking-tight text-[#0A0A0A] mb-1.5"
            >
              Talk with our team
            </h2>
            <p className="text-sm text-neutral-600 mb-6">
              Share your team size and demonstration volume to receive tailored deployment terms.
            </p>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setErrors((prev) => ({ ...prev, name: '' }));
                    }}
                    placeholder="Jordan Patel"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                  />
                  {errors.name && (
                    <p className="text-xs text-red-600 mt-1">{errors.name}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                    Work Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setErrors((prev) => ({ ...prev, email: '' }));
                    }}
                    placeholder="jordan@company.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                  />
                  {errors.email && (
                    <p className="text-xs text-red-600 mt-1">{errors.email}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                    Company Name
                  </label>
                  <input
                    type="text"
                    value={company}
                    onChange={(e) => {
                      setCompany(e.target.value);
                      setErrors((prev) => ({ ...prev, company: '' }));
                    }}
                    placeholder="Acme Systems"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                  />
                  {errors.company && (
                    <p className="text-xs text-red-600 mt-1">{errors.company}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                    Plan Interest
                  </label>
                  <select
                    value={plan}
                    onChange={(e) => setPlan(e.target.value as SalesInquiry['plan'])}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                  >
                    <option value="Starter">Starter</option>
                    <option value="Professional">Professional</option>
                    <option value="Enterprise">Enterprise</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Sales Team Size
                </label>
                <select
                  value={teamSize}
                  onChange={(e) => setTeamSize(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
                >
                  <option value="1–10">1–10 team members</option>
                  <option value="11–25">11–25 team members</option>
                  <option value="25–100">25–100 team members</option>
                  <option value="100+">100+ enterprise team</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
                  Product Demo Goals (Optional)
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Tell us about your monthly inbound demo volume or target CRM..."
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-sm font-medium text-neutral-700 hover:text-[#0A0A0A] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#FF6B1A] hover:bg-[#E55A0F] rounded-lg transition-colors whitespace-nowrap"
                >
                  Submit Sales Inquiry
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
