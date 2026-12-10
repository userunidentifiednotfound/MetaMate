import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, ArrowRight } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { useApp } from '../context/AppContext';

interface AuthModalProps {
  open: boolean;
  mode: 'signin' | 'getstarted';
  onClose: () => void;
}

export function AuthModal({ open, mode, onClose }: AuthModalProps) {
  const navigate = useNavigate();
  const { signInWorkspace, state } = useApp();
  const [email, setEmail] = useState(state.settings.email);
  const [password, setPassword] = useState('••••••••••••');
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Enter a valid work email address.');
      return;
    }
    if (password.trim().length < 4) {
      setError('Enter your workspace password.');
      return;
    }
    signInWorkspace(email.trim());
    onClose();
    navigate('/dashboard');
  };

  const handleInstantAccess = () => {
    signInWorkspace(state.settings.email);
    onClose();
    navigate('/dashboard');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md p-7 shadow-xl relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute top-5 right-5 text-neutral-500 hover:text-[#0A0A0A] p-1.5 rounded-md hover:bg-neutral-100 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="mb-6">
          <BrandMark size="sm" />
          <h2
            id="auth-modal-title"
            className="text-2xl font-bold tracking-tight text-[#0A0A0A] mt-5 mb-1.5"
          >
            {mode === 'signin' ? 'Sign in to MetaMate' : 'Launch your MetaMate workspace'}
          </h2>
          <p className="text-sm text-neutral-600">
            {mode === 'signin'
              ? 'Access your AI agent, upcoming product demos, and sales intelligence.'
              : 'Explore the full interactive Phase 1 dashboard with local demo persistence.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Work Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0A0A0A] mb-1.5">
              Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>

          {error && <p className="text-xs text-red-600">{error}</p>}

          <button
            type="submit"
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0A0A0A] hover:bg-neutral-800 rounded-lg transition-colors"
          >
            <span>{mode === 'signin' ? 'Sign In to Dashboard' : 'Create Demo Workspace'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="flex-1 h-px bg-neutral-200" />
          <span className="text-xs text-neutral-500">or</span>
          <div className="flex-1 h-px bg-neutral-200" />
        </div>

        <button
          type="button"
          onClick={handleInstantAccess}
          className="w-full px-4 py-2.5 text-sm font-semibold text-[#0A0A0A] bg-[#FAFAFA] border border-neutral-200 hover:border-[#0A0A0A] rounded-lg transition-colors"
        >
          Continue with Demo Account ({state.settings.fullName})
        </button>
      </div>
    </div>
  );
}
