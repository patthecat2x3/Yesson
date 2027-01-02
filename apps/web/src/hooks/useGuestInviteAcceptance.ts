import type { GuestInvite } from '@yesson/contracts';
import { useEffect, useRef } from 'react';
import { useIdentityErrorText } from '../components/people/use-identity-error';
import {
  acceptGuestInvite,
  clearPendingGuestInvite,
  readPendingGuestInvite,
} from '../lib/identity-api';
import type { AuthGateState } from './useAuthSession';

/** Redeems the guest invite link that opened the app, once the visitor is signed in. */
export function useGuestInviteAcceptance(options: {
  gate: AuthGateState;
  onSignInRequired: () => void;
  onAccepted: (invite: GuestInvite) => void | Promise<void>;
  onFailed: (message: string) => void;
}): void {
  const describeError = useIdentityErrorText();
  const latestRef = useRef({ ...options, describeError });
  latestRef.current = { ...options, describeError };
  const { gate } = options;

  useEffect(() => {
    const token = readPendingGuestInvite();
    if (!token) return;
    if (gate === 'anonymous_open') {
      latestRef.current.onSignInRequired();
      return;
    }
    if (gate !== 'authenticated') return;
    // Cleared first: a link works once, and a second attempt would only report a conflict.
    clearPendingGuestInvite();
    void acceptGuestInvite(token)
      .then(({ invite }) => latestRef.current.onAccepted(invite))
      .catch((err: unknown) => latestRef.current.onFailed(latestRef.current.describeError(err)));
  }, [gate]);
}
