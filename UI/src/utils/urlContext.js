import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { decryptId } from './encryption';

export const CONTEXT_STORAGE_KEYS = {
  projectId: 'selectedProjectId',
  universityId: 'selectedUniversityId',
  paperId: 'selectedPaperId',
  subjectId: 'selectedSubjectId',
  departmentId: 'selectedDepartmentId',
  editPaperId: 'editPaperId',
  editBatch: 'editBatchId',
  userId: 'selectedProfileUserId',
  scriptId: 'selectedMarkingScriptId',
};

const ENCRYPTED_PARAMS = new Set(['projectId', 'paperId', 'subjectId', 'editPaperId', 'userId', 'scriptId']);

const ALL_ID_PARAMS = new Set([
  'projectId',
  'universityId',
  'paperId',
  'subjectId',
  'departmentId',
  'editPaperId',
  'editBatch',
  'userId',
  'scriptId',
  'projectPaperId',
  'allocationId',
  'batchId',
  'markingId',
]);

export const notifyContextChange = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('osm-context-change'));
  }
};

/**
 * Reads an ID from URL searchParams (saving to sessionStorage if present) or falls back to sessionStorage.
 */
export const getContextId = (searchParams, paramName, customKey = null) => {
  const storageKey = customKey || CONTEXT_STORAGE_KEYS[paramName] || `ctx_${paramName}`;
  const raw = searchParams?.get?.(paramName);
  if (raw) {
    const val = ENCRYPTED_PARAMS.has(paramName) ? decryptId(raw) : raw;
    if (val) {
      sessionStorage.setItem(storageKey, String(val));
      return String(val);
    }
  }
  return sessionStorage.getItem(storageKey) || null;
};

/**
 * Persists or clears a navigation context ID in sessionStorage and notifies subscribed hooks.
 */
export const setContextId = (paramName, value, customKey = null) => {
  const storageKey = customKey || CONTEXT_STORAGE_KEYS[paramName] || `ctx_${paramName}`;
  if (value !== undefined && value !== null && String(value) !== '') {
    sessionStorage.setItem(storageKey, String(value));
  } else {
    sessionStorage.removeItem(storageKey);
  }
  notifyContextChange();
};

/**
 * Reactive hook to read and subscribe to a context ID stored via setContextId or URL params.
 */
export const useContextId = (paramName, customKey = null) => {
  const [searchParams] = useSearchParams();
  const storageKey = customKey || CONTEXT_STORAGE_KEYS[paramName] || `ctx_${paramName}`;
  const [value, setValue] = useState(() => getContextId(searchParams, paramName, storageKey));

  useEffect(() => {
    const sync = () => setValue(getContextId(searchParams, paramName, storageKey));
    sync();
    window.addEventListener('osm-context-change', sync);
    return () => window.removeEventListener('osm-context-change', sync);
  }, [searchParams, paramName, storageKey]);

  return value;
};

/**
 * Captures any ID route/query parameters into sessionStorage and returns a clean URL without IDs,
 * or null if the URL is already clean.
 */
export const extractAndStripUrlIds = (pathname, search) => {
  let changed = false;
  let cleanPathname = pathname;

  const markingMatch = pathname.match(/^\/marking\/([^/]+)$/);
  if (markingMatch) {
    const decScriptId = decryptId(markingMatch[1]);
    if (decScriptId) {
      sessionStorage.setItem(CONTEXT_STORAGE_KEYS.scriptId, String(decScriptId));
    }
    cleanPathname = '/marking';
    changed = true;
  }

  const params = new URLSearchParams(search || '');
  const isReports = cleanPathname === '/reports' || cleanPathname === '/admin/reports';

  for (const key of Array.from(params.keys())) {
    if (!ALL_ID_PARAMS.has(key)) continue;
    const raw = params.get(key);
    if (raw) {
      const dec = ENCRYPTED_PARAMS.has(key) ? decryptId(raw) : raw;
      if (dec) {
        const targetKey =
          key === 'projectId' && isReports
            ? 'reportsProjectId'
            : (CONTEXT_STORAGE_KEYS[key] || `ctx_${key}`);
        sessionStorage.setItem(targetKey, String(dec));
      }
    }
    params.delete(key);
    changed = true;
  }

  if (!changed) return null;
  const cleanQs = params.toString();
  return cleanQs ? `${cleanPathname}?${cleanQs}` : cleanPathname;
};
