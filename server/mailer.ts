import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import nodemailer from 'nodemailer';
import { appendAuditLog } from './phase4Engine.ts';

export interface MeetingReportEmailInput {
  meetingId?: string;
  meetingTitle?: string;
  companyName?: string;
  executiveSummary: string;
  detailedSummary?: string;
  requirements?: string[];
  prospectRequirements?: string[];
  buyingSignals?: string[];
  followUpRecommendations?: string[];
  nextActions?: string[];
  customerSentiment?: string;
  sentiment?: string;
  leadQuality?: string;
  leadScore?: number;
  purchaseIntent?: string;
  salesAnalysis?: {
    leadQuality?: string;
    leadScore?: number;
    conversionProbabilityPct?: number;
    purchaseIntent?: string;
  };
  generatedAt?: string;
}

export type EmailDispatchType = 'meeting_invite' | 'meeting_report' | 'human_alert';
export type EmailDeliveryStatus = 'Sent' | 'Queued (SMTP Not Configured)' | 'Failed';
export type EmailTransportMode = 'smtp' | 'workspace_outbox';

export interface EmailDispatchRecord {
  id: string;
  meetingId: string;
  emailType: EmailDispatchType;
  recipients: string[];
  subject: string;
  bodyText: string;
  bodyHtml: string;
  deliveryStatus: EmailDeliveryStatus;
  transportMode: EmailTransportMode;
  providerMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export function initMailerTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_dispatches (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      email_type TEXT NOT NULL,
      recipients_json TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      body_html TEXT NOT NULL,
      delivery_status TEXT NOT NULL,
      transport_mode TEXT NOT NULL,
      provider_message_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_dispatches_meeting ON email_dispatches(meeting_id, created_at DESC);
  `);
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

export function isValidEmail(email: string): boolean {
  const clean = email.trim();
  return clean.length > 3 && clean.length <= 254 && EMAIL_REGEX.test(clean);
}

export function normalizeEmailList(inputs: Array<string | string[] | null | undefined>): string[] {
  const unique = new Map<string, string>();
  for (const item of inputs) {
    if (!item) continue;
    const rawParts = Array.isArray(item)
      ? item
      : String(item)
          .split(/[,;\n]+/)
          .map((s) => s.trim());
    for (const part of rawParts) {
      // Extract email inside "Name <email@domain.com>" if provided
      const angleMatch = part.match(/<([^>]+)>/);
      const candidate = (angleMatch ? angleMatch[1] : part).trim();
      if (isValidEmail(candidate)) {
        const key = candidate.toLowerCase();
        if (!unique.has(key)) {
          unique.set(key, candidate);
        }
      }
    }
  }
  return Array.from(unique.values());
}

function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

function mapEmailDispatchRow(row: Record<string, unknown>): EmailDispatchRecord {
  let recipients: string[] = [];
  try {
    const parsed = JSON.parse(String(row.recipients_json || '[]'));
    if (Array.isArray(parsed)) recipients = parsed.map((v) => String(v));
  } catch {
    recipients = [];
  }
  return {
    id: String(row.id),
    meetingId: String(row.meeting_id),
    emailType: (String(row.email_type || 'meeting_invite') as EmailDispatchType),
    recipients,
    subject: String(row.subject || ''),
    bodyText: String(row.body_text || ''),
    bodyHtml: String(row.body_html || ''),
    deliveryStatus: (String(row.delivery_status || 'Queued (SMTP Not Configured)') as EmailDeliveryStatus),
    transportMode: (String(row.transport_mode || 'workspace_outbox') as EmailTransportMode),
    providerMessageId: row.provider_message_id ? String(row.provider_message_id) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at || ''),
  };
}

export function listEmailDispatches(db: DatabaseSync, meetingId?: string, limit = 50): EmailDispatchRecord[] {
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  if (meetingId) {
    const rows = db
      .prepare(`SELECT * FROM email_dispatches WHERE meeting_id = ? ORDER BY created_at DESC LIMIT ?`)
      .all(meetingId, safeLimit) as Record<string, unknown>[];
    return rows.map(mapEmailDispatchRow);
  }
  const rows = db
    .prepare(`SELECT * FROM email_dispatches ORDER BY created_at DESC LIMIT ?`)
    .all(safeLimit) as Record<string, unknown>[];
  return rows.map(mapEmailDispatchRow);
}

export async function sendMailWithFallback(
  db: DatabaseSync,
  params: {
    meetingId: string;
    emailType: EmailDispatchType;
    recipients: string[];
    subject: string;
    bodyText: string;
    bodyHtml: string;
    broadcastWs?: (event: string, payload: unknown) => void;
    actor?: string;
  }
): Promise<EmailDispatchRecord> {
  const id = `mail-${crypto.randomUUID().slice(0, 10)}`;
  const nowIso = new Date().toISOString();
  const recipients = normalizeEmailList([params.recipients]);
  const cleanSubject = String(params.subject || 'MetaMate Notification').slice(0, 220);

  let deliveryStatus: EmailDeliveryStatus = 'Queued (SMTP Not Configured)';
  let transportMode: EmailTransportMode = 'workspace_outbox';
  let providerMessageId: string | null = null;
  let errorMessage: string | null = null;

  if (recipients.length === 0) {
    errorMessage = 'No valid email recipients supplied.';
  } else if (isSmtpConfigured()) {
    transportMode = 'smtp';
    try {
      const host = process.env.SMTP_HOST!.trim();
      const port = Number(process.env.SMTP_PORT || '587');
      const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
      const user = process.env.SMTP_USER!.trim();
      const pass = process.env.SMTP_PASS!.trim();
      const from = (process.env.SMTP_FROM || `MetaMate AI <${user}>`).trim();

      const transporter = nodemailer.createTransport({
        host,
        port: Number.isFinite(port) && port > 0 ? port : 587,
        secure,
        auth: { user, pass },
      });

      const info = await transporter.sendMail({
        from,
        to: recipients.join(', '),
        subject: cleanSubject,
        text: params.bodyText,
        html: params.bodyHtml,
      });

      deliveryStatus = 'Sent';
      providerMessageId = info.messageId || null;
    } catch (err) {
      deliveryStatus = 'Failed';
      errorMessage = err instanceof Error ? err.message : 'SMTP delivery failed.';
    }
  } else {
    errorMessage =
      'SMTP credentials are not configured on the server; saved to persistent Workspace Email Outbox.';
  }

  db.prepare(
    `INSERT INTO email_dispatches (
      id, meeting_id, email_type, recipients_json, subject, body_text, body_html,
      delivery_status, transport_mode, provider_message_id, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.meetingId,
    params.emailType,
    JSON.stringify(recipients),
    cleanSubject,
    params.bodyText,
    params.bodyHtml,
    deliveryStatus,
    transportMode,
    providerMessageId,
    errorMessage,
    nowIso
  );

  const record: EmailDispatchRecord = {
    id,
    meetingId: params.meetingId,
    emailType: params.emailType,
    recipients,
    subject: cleanSubject,
    bodyText: params.bodyText,
    bodyHtml: params.bodyHtml,
    deliveryStatus,
    transportMode,
    providerMessageId,
    errorMessage,
    createdAt: nowIso,
  };

  appendAuditLog(db, {
    actor: params.actor || 'MetaMate Mailer',
    actorRole: 'AI Agent',
    originType: 'AI Recommendation',
    action: `Email Dispatch (${params.emailType})`,
    entityType: 'email_dispatch',
    entityId: id,
    outcome: `${deliveryStatus} -> ${recipients.join(', ') || 'No recipients'}`,
  });

  params.broadcastWs?.('email:dispatched', record);
  return record;
}

export interface MeetingEmailTarget {
  id: string;
  title: string;
  company: string;
  contactName?: string;
  contactEmail?: string;
  organizer?: string;
  attendees?: string[];
  meetLink: string;
  dateTime: string;
  timeZone: string;
  durationMinutes?: number;
  agentRole?: string;
  language?: string;
  purpose?: string;
}

function resolveJoinUrl(meetLink: string, originUrl?: string): string {
  const link = String(meetLink || '').trim();
  if (!link) return '';
  if (/^https?:\/\//i.test(link)) return link;
  const base = (originUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  return link.startsWith('/') ? `${base}${link}` : `${base}/${link}`;
}

function getWorkspaceFallbackEmails(db: DatabaseSync): string[] {
  const row = db
    .prepare(`SELECT user_email FROM oauth_sessions ORDER BY updated_at DESC LIMIT 1`)
    .get() as { user_email?: string } | undefined;
  return normalizeEmailList([row?.user_email]);
}

export async function sendMeetingInviteEmail(
  db: DatabaseSync,
  meeting: MeetingEmailTarget,
  broadcastWs?: (event: string, payload: unknown) => void,
  options?: { extraRecipients?: string[]; originUrl?: string; actor?: string; joinUrlOverride?: string }
): Promise<EmailDispatchRecord> {
  const recipients = normalizeEmailList([
    meeting.contactEmail,
    meeting.attendees || [],
    meeting.organizer,
    options?.extraRecipients || [],
  ]);
  const finalRecipients = recipients.length > 0 ? recipients : getWorkspaceFallbackEmails(db);
  const joinUrl =
    options?.joinUrlOverride || resolveJoinUrl(meeting.meetLink, options?.originUrl);
  const language = meeting.language || 'English (US)';
  const agentRole = meeting.agentRole || 'Sales Manager';
  const duration = meeting.durationMinutes || 30;
  const contactGreeting = meeting.contactName?.trim()
    ? `Hello ${meeting.contactName.trim()},`
    : 'Hello,';

  const subject = `Meeting Invitation: ${meeting.title} (${meeting.company})`;

  const bodyText = [
    contactGreeting,
    '',
    `You are invited to a live MetaMate AI meeting session:`,
    `- Meeting: ${meeting.title}`,
    `- Organization: ${meeting.company}`,
    `- Scheduled Time: ${meeting.dateTime} (${meeting.timeZone}) · ${duration} mins`,
    `- AI Role & Language: ${agentRole} · ${language}`,
    meeting.purpose ? `- Purpose: ${meeting.purpose}` : '',
    `- Join Meeting Link: ${joinUrl || meeting.meetLink}`,
    '',
    'MetaMate AI will present live product capabilities and automatically generate a post-meeting summary report when the call concludes.',
  ]
    .filter(Boolean)
    .join('\n');

  const bodyHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #E5E7EB; background: #FFFFFF; color: #0A0A0A;">
      <div style="background: #0A0A0A; color: #FFFFFF; padding: 20px 24px;">
        <div style="font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #FF6B1A; font-weight: 700;">MetaMate AI Meeting Invitation</div>
        <h1 style="margin: 6px 0 0; font-size: 20px; line-height: 1.3;">${escapeHtml(meeting.title)}</h1>
      </div>
      <div style="padding: 24px; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;">${escapeHtml(contactGreeting)}</p>
        <p>Your live product demonstration and consultative session has been scheduled:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #FAFAFA; border: 1px solid #E5E7EB;">
          <tr><td style="padding: 8px 12px; font-weight: 600; width: 150px; border-bottom: 1px solid #E5E7EB;">Company</td><td style="padding: 8px 12px; border-bottom: 1px solid #E5E7EB;">${escapeHtml(meeting.company)}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: 600; border-bottom: 1px solid #E5E7EB;">Date &amp; Time</td><td style="padding: 8px 12px; border-bottom: 1px solid #E5E7EB;">${escapeHtml(meeting.dateTime)} (${escapeHtml(meeting.timeZone)}) · ${escapeHtml(duration)} min</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: 600; border-bottom: 1px solid #E5E7EB;">AI Specialist</td><td style="padding: 8px 12px; border-bottom: 1px solid #E5E7EB;">${escapeHtml(agentRole)}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: 600;">Language</td><td style="padding: 8px 12px;">${escapeHtml(language)}</td></tr>
        </table>
        ${meeting.purpose ? `<p><strong>Agenda:</strong> ${escapeHtml(meeting.purpose)}</p>` : ''}
        ${
          joinUrl
            ? `<div style="margin: 22px 0;"><a href="${escapeHtml(joinUrl)}" style="display: inline-block; background: #FF6B1A; color: #FFFFFF; text-decoration: none; font-weight: 700; padding: 12px 22px; font-size: 14px;">Join Live Meeting</a></div>`
            : ''
        }
        <p style="color: #6B7280; font-size: 12px; margin-bottom: 0;">Direct Link: ${escapeHtml(joinUrl || meeting.meetLink)}</p>
      </div>
    </div>
  `.trim();

  return sendMailWithFallback(db, {
    meetingId: meeting.id,
    emailType: 'meeting_invite',
    recipients: finalRecipients,
    subject,
    bodyText,
    bodyHtml,
    broadcastWs,
    actor: options?.actor || 'Meeting Scheduler',
  });
}

export async function sendPostMeetingReportEmail(
  db: DatabaseSync,
  meeting: Partial<MeetingEmailTarget> & { id: string; title?: string; company?: string },
  report: MeetingReportEmailInput,
  broadcastWs?: (event: string, payload: unknown) => void,
  options?: { extraRecipients?: string[]; actor?: string }
): Promise<EmailDispatchRecord> {
  const row = db
    .prepare(`SELECT * FROM meetings WHERE id = ?`)
    .get(meeting.id) as Record<string, unknown> | undefined;

  let rowAttendees: string[] = [];
  if (row?.attendees_json) {
    try {
      const parsed = JSON.parse(String(row.attendees_json));
      if (Array.isArray(parsed)) rowAttendees = parsed.map((v) => String(v));
    } catch {
      rowAttendees = [];
    }
  }

  const recipients = normalizeEmailList([
    meeting.contactEmail,
    meeting.attendees || [],
    meeting.organizer,
    row?.contact_email ? String(row.contact_email) : null,
    row?.organizer ? String(row.organizer) : null,
    rowAttendees,
    options?.extraRecipients || [],
  ]);
  const finalRecipients = recipients.length > 0 ? recipients : getWorkspaceFallbackEmails(db);

  const title = meeting.title || report.meetingTitle || String(row?.title || 'MetaMate Meeting');
  const company = meeting.company || report.companyName || String(row?.company || 'Workspace');
  const leadQuality = report.leadQuality || report.salesAnalysis?.leadQuality || 'Qualified';
  const leadScore =
    typeof report.leadScore === 'number'
      ? report.leadScore
      : typeof report.salesAnalysis?.conversionProbabilityPct === 'number'
        ? report.salesAnalysis.conversionProbabilityPct
        : typeof report.salesAnalysis?.leadScore === 'number'
          ? report.salesAnalysis.leadScore
          : 70;
  const sentiment = report.sentiment || report.customerSentiment || 'Positive';
  const purchaseIntent =
    report.purchaseIntent || report.salesAnalysis?.purchaseIntent || 'Evaluating Product Fit';
  const generatedAt = report.generatedAt || new Date().toISOString();
  const requirementsList = (report.requirements || report.prospectRequirements || []).map(String);
  const buyingSignalsList = (report.buyingSignals || []).map(String);
  const nextActionsList = (report.followUpRecommendations || report.nextActions || []).map(String);

  const subject = `Post-Meeting Report: ${title} (${company}) — Lead Score ${leadScore}/100`;

  const bodyText = [
    `Post-Meeting Summary & Analysis — ${title} (${company})`,
    `Generated: ${generatedAt}`,
    `Lead Quality: ${leadQuality} (${leadScore}/100) · Sentiment: ${sentiment}`,
    `Purchase Intent: ${purchaseIntent}`,
    '',
    `EXECUTIVE SUMMARY:`,
    report.executiveSummary,
    '',
    `PROSPECT REQUIREMENTS:`,
    ...(requirementsList.length > 0
      ? requirementsList.map((r: string) => `- ${r}`)
      : ['- None explicitly recorded']),
    '',
    `BUYING SIGNALS:`,
    ...(buyingSignalsList.length > 0
      ? buyingSignalsList.map((s: string) => `- ${s}`)
      : ['- None explicitly recorded']),
    '',
    `RECOMMENDED NEXT ACTIONS:`,
    ...(nextActionsList.length > 0
      ? nextActionsList.map((a: string) => `- ${a}`)
      : ['- Follow up with meeting recap']),
  ].join('\n');

  const renderList = (items: string[], emptyLabel: string) =>
    items.length > 0
      ? `<ul style="margin: 6px 0 14px; padding-left: 18px;">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
      : `<p style="color: #6B7280; margin: 4px 0 14px;">${escapeHtml(emptyLabel)}</p>`;

  const bodyHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 640px; margin: 0 auto; border: 1px solid #E5E7EB; background: #FFFFFF; color: #0A0A0A;">
      <div style="background: #0A0A0A; color: #FFFFFF; padding: 20px 24px;">
        <div style="font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #FF6B1A; font-weight: 700;">MetaMate Automated Post-Meeting Report</div>
        <h1 style="margin: 6px 0 0; font-size: 20px; line-height: 1.3;">${escapeHtml(title)} — ${escapeHtml(company)}</h1>
      </div>
      <div style="padding: 24px; font-size: 14px; line-height: 1.6;">
        <div style="display: flex; gap: 16px; margin-bottom: 18px; padding: 12px 16px; background: #FAFAFA; border: 1px solid #E5E7EB;">
          <div><strong>Lead Quality:</strong> ${escapeHtml(leadQuality)} (${escapeHtml(leadScore)}/100)</div>
          <div><strong>Sentiment:</strong> ${escapeHtml(sentiment)}</div>
          <div><strong>Intent:</strong> ${escapeHtml(purchaseIntent)}</div>
        </div>
        <h3 style="margin: 0 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #374151;">Executive Summary</h3>
        <p style="margin-top: 0;">${escapeHtml(report.executiveSummary)}</p>
        <h3 style="margin: 14px 0 4px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #374151;">Prospect Requirements</h3>
        ${renderList(requirementsList, 'None explicitly recorded.')}
        <h3 style="margin: 14px 0 4px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #374151;">Buying Signals</h3>
        ${renderList(buyingSignalsList, 'None explicitly recorded.')}
        <h3 style="margin: 14px 0 4px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #374151;">Recommended Next Actions</h3>
        ${renderList(nextActionsList, 'Follow up with attendees.')}
      </div>
    </div>
  `.trim();

  return sendMailWithFallback(db, {
    meetingId: meeting.id,
    emailType: 'meeting_report',
    recipients: finalRecipients,
    subject,
    bodyText,
    bodyHtml,
    broadcastWs,
    actor: options?.actor || 'Post-Meeting Report Engine',
  });
}
