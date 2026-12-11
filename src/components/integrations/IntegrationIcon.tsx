import React from 'react';
import { Calendar, Mail, Video } from 'lucide-react';

interface IntegrationIconProps {
  id: string;
  className?: string;
}

export function IntegrationIcon({ id, className = 'w-5 h-5' }: IntegrationIconProps) {
  switch (id) {
    case 'salesforce':
      // Recognizable multi-lobe Salesforce CRM cloud mark
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M10.2 6.2a4.3 4.3 0 0 1 7.6 1.6 3.5 3.5 0 0 1 2.7 3.4 3.4 3.4 0 0 1-3.4 3.4H7.1a3.6 3.6 0 0 1-.4-7.18 4.1 4.1 0 0 1 3.5-1.22Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <circle cx="9.2" cy="11.2" r="0.9" fill="#FF6B1A" />
          <circle cx="12.2" cy="11.2" r="0.9" fill="currentColor" />
          <circle cx="15.2" cy="11.2" r="0.9" fill="currentColor" />
        </svg>
      );

    case 'hubspot':
      // Recognizable HubSpot sprocket node mark
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="3.4" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="12" cy="4.4" r="1.6" stroke="#FF6B1A" strokeWidth="1.6" />
          <circle cx="18.6" cy="16.2" r="1.6" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="5.4" cy="16.2" r="1.6" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M12 6v2.6M14.9 13.7l2.3 1.5M9.1 13.7l-2.3 1.5"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'slack':
      // Recognizable Slack octothorpe hash mark
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M9.5 4.5v15M14.5 4.5v15M4.5 9.5h15M4.5 14.5h15"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="14.5" cy="9.5" r="1.5" fill="#FF6B1A" />
        </svg>
      );

    case 'zoom':
      // Recognizable Zoom video camera mark
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect
            x="3.5"
            y="6.5"
            width="12.5"
            height="11"
            rx="2.5"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="m16 10 4.5-2.6v9.2L16 14v-4Z"
            stroke="#FF6B1A"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'notion':
      // Recognizable Notion 3D page cube with serif N
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect
            x="4"
            y="4"
            width="16"
            height="16"
            rx="2.5"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="M8.5 16V8.2l6.8 7.6V8.2"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="15.3" cy="8.2" r="1" fill="#FF6B1A" />
        </svg>
      );

    case 'linear':
      // Recognizable Linear angled circle mark
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M6.3 14.7 14.7 6.3M8.4 17.3 17.3 8.4M11.4 19.2l7.8-7.8"
            stroke="#FF6B1A"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'google_calendar':
      return <Calendar className={className} />;

    case 'google_meet':
      return <Video className={className} />;

    case 'workspace_email':
      return <Mail className={className} />;

    default:
      return <Calendar className={className} />;
  }
}
