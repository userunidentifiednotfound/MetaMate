/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const GUEST_LOCKED_ROOM_KEY = 'metamate_guest_locked_room';
const GUEST_LOCKED_SEARCH_KEY = 'metamate_guest_locked_search';
const OPERATOR_SESSION_KEY = 'metamate_operator_session';

export function normalizeRoomSlug(raw: string): string {
  return String(raw || '')
    .trim()
    .split(/[?#]/)[0]
    .replace(/^\/+|\/+$/g, '')
    .replace(/^meet\//i, '')
    .toLowerCase();
}

export function markOperatorSession(): void {
  try {
    const locked = window.sessionStorage.getItem(GUEST_LOCKED_ROOM_KEY);
    if (!locked) {
      window.sessionStorage.setItem(OPERATOR_SESSION_KEY, '1');
    }
  } catch {
    // ignore
  }
}

export function getLockedGuestTarget(): string | null {
  try {
    const lockedRoom = window.sessionStorage.getItem(GUEST_LOCKED_ROOM_KEY);
    if (!lockedRoom) return null;
    const search = window.sessionStorage.getItem(GUEST_LOCKED_SEARCH_KEY) || '';
    return `/meet/${lockedRoom}${search}`;
  } catch {
    return null;
  }
}

export interface GuestRouteEvaluation {
  isExternalGuest: boolean;
  lockedRoomCode: string | null;
  shouldRedirect: boolean;
  redirectTarget: string | null;
}

export function evaluateMeetRouteGuestMode(pathname: string, search: string): GuestRouteEvaluation {
  const isMeetPath = pathname.startsWith('/meet/');
  const matchSlug = isMeetPath ? normalizeRoomSlug(pathname.replace(/^\/meet\//, '')) : '';
  const searchParams = new URLSearchParams(search);
  const hasInvite = searchParams.has('invite');
  const hasHost = searchParams.get('host') === '1' || searchParams.has('role');

  try {
    const existingLocked = window.sessionStorage.getItem(GUEST_LOCKED_ROOM_KEY);

    // If already locked to a room in this tab session
    if (existingLocked) {
      if (matchSlug && matchSlug !== existingLocked) {
        // Trying to visit a different room while locked to another
        const lockedSearch = window.sessionStorage.getItem(GUEST_LOCKED_SEARCH_KEY) || search;
        return {
          isExternalGuest: true,
          lockedRoomCode: existingLocked,
          shouldRedirect: true,
          redirectTarget: `/meet/${existingLocked}${lockedSearch}`,
        };
      }
      return {
        isExternalGuest: true,
        lockedRoomCode: existingLocked,
        shouldRedirect: false,
        redirectTarget: null,
      };
    }

    // If visiting a /meet/:roomCode route
    if (isMeetPath && matchSlug) {
      const isOperator = hasHost || window.sessionStorage.getItem(OPERATOR_SESSION_KEY) === '1';
      if (!isOperator && (hasInvite || !hasHost)) {
        // Lock this tab session to this external guest room
        window.sessionStorage.setItem(GUEST_LOCKED_ROOM_KEY, matchSlug);
        window.sessionStorage.setItem(GUEST_LOCKED_SEARCH_KEY, search);
        return {
          isExternalGuest: true,
          lockedRoomCode: matchSlug,
          shouldRedirect: false,
          redirectTarget: null,
        };
      }
    }

    // If visiting non-meet route (dashboard, landing, etc.)
    const lockedTarget = getLockedGuestTarget();
    if (lockedTarget && !isMeetPath) {
      return {
        isExternalGuest: true,
        lockedRoomCode: window.sessionStorage.getItem(GUEST_LOCKED_ROOM_KEY),
        shouldRedirect: true,
        redirectTarget: lockedTarget,
      };
    }
  } catch {
    // fallback
  }

  return {
    isExternalGuest: false,
    lockedRoomCode: null,
    shouldRedirect: false,
    redirectTarget: null,
  };
}

export function isGuestSessionActiveSync(): boolean {
  try {
    if (window.sessionStorage.getItem(GUEST_LOCKED_ROOM_KEY)) return true;
    const path = window.location.pathname;
    const search = window.location.search;
    if (path.startsWith('/meet/')) {
      const params = new URLSearchParams(search);
      const isHost = params.get('host') === '1' || params.has('role');
      if (!isHost && window.sessionStorage.getItem(OPERATOR_SESSION_KEY) !== '1') {
        return true;
      }
    }
  } catch {
    // fallback
  }
  return false;
}
