import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Meeting } from '../../types/metamate';

interface MeetingCalendarViewProps {
  meetings: Meeting[];
  selectedMeetingId: string | null;
  onSelectMeeting: (meeting: Meeting) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function MeetingCalendarView({
  meetings,
  selectedMeetingId,
  onSelectMeeting,
}: MeetingCalendarViewProps) {
  const [cursorDate, setCursorDate] = useState(() => {
    const first = meetings[0]?.dateTime ? new Date(meetings[0].dateTime) : new Date();
    return Number.isNaN(first.getTime())
      ? new Date()
      : new Date(first.getFullYear(), first.getMonth(), 1);
  });

  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();

  const { days, monthLabel } = useMemo(() => {
    const firstDay = new Date(year, month, 1);
    const startOffset = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateKey: string | null; dayNum: number | null }> = [];

    for (let i = 0; i < startOffset; i++) {
      cells.push({ dateKey: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mStr = String(month + 1).padStart(2, '0');
      const dStr = String(d).padStart(2, '0');
      cells.push({ dateKey: `${year}-${mStr}-${dStr}`, dayNum: d });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dateKey: null, dayNum: null });
    }
    const label = firstDay.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    return { days: cells, monthLabel: label };
  }, [year, month]);

  const meetingsByDay = useMemo(() => {
    const map = new Map<string, Meeting[]>();
    for (const m of meetings) {
      const dateKey = m.dateTime.slice(0, 10);
      const list = map.get(dateKey) || [];
      list.push(m);
      map.set(dateKey, list);
    }
    return map;
  }, [meetings]);

  const todayKey = new Date().toISOString().slice(0, 10);

  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
        <h4 className="text-sm font-bold text-[#0A0A0A]">{monthLabel}</h4>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCursorDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
            className="px-3 py-1.5 text-xs font-medium text-neutral-700 border border-neutral-200 hover:border-[#0A0A0A] rounded-md transition-colors"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setCursorDate(new Date(year, month - 1, 1))}
            aria-label="Previous month"
            className="p-1.5 border border-neutral-200 hover:border-[#0A0A0A] rounded-md transition-colors"
          >
            <ChevronLeft className="w-4 h-4 text-[#0A0A0A]" />
          </button>
          <button
            type="button"
            onClick={() => setCursorDate(new Date(year, month + 1, 1))}
            aria-label="Next month"
            className="p-1.5 border border-neutral-200 hover:border-[#0A0A0A] rounded-md transition-colors"
          >
            <ChevronRight className="w-4 h-4 text-[#0A0A0A]" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 border-b border-neutral-200 bg-[#FAFAFA]">
        {WEEKDAYS.map((day) => (
          <div
            key={day}
            className="py-2.5 px-3 text-[11px] font-semibold text-neutral-500 text-center border-r last:border-r-0 border-neutral-200"
          >
            {day}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {days.map((cell, idx) => {
          const dayMeetings = cell.dateKey ? meetingsByDay.get(cell.dateKey) || [] : [];
          const isToday = cell.dateKey === todayKey;
          return (
            <div
              key={cell.dateKey ?? `empty-${idx}`}
              className={`min-h-[108px] p-2 border-r border-b border-neutral-200 last:border-r-0 ${
                cell.dateKey ? 'bg-white' : 'bg-[#FAFAFA]'
              }`}
            >
              {cell.dayNum !== null && (
                <>
                  <div className="flex items-center justify-between mb-1.5">
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        isToday
                          ? 'font-bold text-[#FF6B1A]'
                          : 'font-medium text-neutral-500'
                      }`}
                    >
                      {cell.dayNum}
                    </span>
                    {dayMeetings.length > 0 && (
                      <span className="text-[10px] font-mono text-neutral-400 tabular-nums">
                        {dayMeetings.length}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    {dayMeetings.slice(0, 3).map((mtg) => {
                      const isSelected = selectedMeetingId === mtg.id;
                      return (
                        <button
                          key={mtg.id}
                          type="button"
                          onClick={() => onSelectMeeting(mtg)}
                          className={`w-full text-left px-2 py-1 rounded text-[11px] leading-tight transition-colors border truncate block ${
                            isSelected
                              ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                              : mtg.status === 'In Progress'
                              ? 'bg-[#FFF4ED] text-[#0A0A0A] border-[#FF6B1A]'
                              : mtg.status === 'Cancelled'
                              ? 'bg-[#FAFAFA] text-neutral-400 border-neutral-200 line-through'
                              : 'bg-[#FAFAFA] text-[#0A0A0A] border-neutral-200 hover:border-[#0A0A0A]'
                          }`}
                          title={`${mtg.title} (${mtg.company})`}
                        >
                          <span className="font-mono mr-1">
                            {mtg.dateTime.slice(11, 16) || '09:00'}
                          </span>
                          <span className="font-medium">{mtg.company}</span>
                        </button>
                      );
                    })}
                    {dayMeetings.length > 3 && (
                      <p className="text-[10px] text-neutral-500 pl-1">
                        +{dayMeetings.length - 3} more
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
