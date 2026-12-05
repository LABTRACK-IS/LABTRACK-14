import { useState, useEffect, useRef, useCallback } from 'react';
import { apiClient } from '@/lib/api-client';

export interface PcSession {
  sessionId: string;
  workstationId: string;
  studentId: string;
  startTime: string;
  status: 'ACTIVE' | 'WARNING_GRACE' | 'ENDED' | 'EXPIRED';
  lastHeartbeatTime: string;
}

const GUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const usePcSession = (sessionId: string | null) => {
  const [session, setSession] = useState<PcSession | null>(null);
  const [isWarningActive, setIsWarningActive] = useState<boolean>(false);
  const [graceCountdown, setGraceCountdown] = useState<number>(30);
  const [error, setError] = useState<string | null>(null);

  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isValidGuid = Boolean(sessionId && GUID_REGEX.test(sessionId));

  const sendHeartbeat = useCallback(async () => {
    if (!sessionId || !GUID_REGEX.test(sessionId)) return;
    try {
      const response = await apiClient.post<PcSession>('/api/v1/pc-usage/heartbeat', {
        sessionId,
        qrToken: 'AUTO',
      });
      const data = (response as any)?.data?.data ?? (response as any)?.data;
      if (data && typeof data === 'object') {
        setSession(data);
        if (data.status === 'WARNING_GRACE') {
          setIsWarningActive(true);
        } else {
          setIsWarningActive(false);
          setGraceCountdown(30);
        }
      }
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Heartbeat sync failed.');
    }
  }, [sessionId]);

  const endSession = useCallback(async () => {
    if (!sessionId || !GUID_REGEX.test(sessionId)) return;
    try {
      await apiClient.post('/api/v1/pc-usage/end-session/' + sessionId, {});
      setSession(null);
      setIsWarningActive(false);
      if (!window.location.pathname.includes('/student')) {
        window.location.href = '/login/admin';
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to end session cleanly.');
    }
  }, [sessionId]);

  useEffect(() => {
    if (!isValidGuid) return;
    void sendHeartbeat();
    heartbeatTimerRef.current = setInterval(() => void sendHeartbeat(), 30000);
    return () => {
      if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    };
  }, [isValidGuid, sendHeartbeat]);

  useEffect(() => {
    if (isWarningActive) {
      countdownTimerRef.current = setInterval(() => {
        setGraceCountdown((prev) => {
          if (prev <= 1) {
            if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
            void endSession();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      setGraceCountdown(30);
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    }
    return () => {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    };
  }, [isWarningActive, endSession]);

  return { session, isWarningActive, graceCountdown, error, sendHeartbeat, endSession };
};

export default usePcSession;