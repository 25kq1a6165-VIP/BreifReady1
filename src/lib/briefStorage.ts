import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { BRIEF_LIMITS, type BriefReview } from '../types/brief';

function sanitizeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '');
  }
  return `brief_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function clamp(str: string, max: number): string {
  return (str ?? '').trim().slice(0, max);
}

function formatTimestamp(value: unknown): string | null {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return null;
}

export async function ensureUserProfile(user: User): Promise<void> {
  if (!user.emailVerified) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const safeName = clamp(user.displayName || user.email?.split('@')[0] || 'Workspace User', BRIEF_LIMITS.DISPLAY_NAME_MAX);
  const rawPhoto = user.photoURL || '';
  const safePhoto =
    rawPhoto.startsWith('https://') || rawPhoto.startsWith('http://')
      ? rawPhoto.slice(0, BRIEF_LIMITS.PHOTO_URL_MAX)
      : '';

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName: safeName,
        photoURL: safePhoto,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      if (existing.displayName !== safeName || existing.photoURL !== safePhoto) {
        await updateDoc(ref, {
          displayName: safeName,
          photoURL: safePhoto,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    // Don't block workspace access if profile sync fails; surface via structured log
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function serializeBriefPayload(review: BriefReview) {
  return {
    title: clamp(review.title || 'Untitled brief', BRIEF_LIMITS.TITLE_MAX) || 'Untitled brief',
    confirmed: review.confirmed.slice(0, BRIEF_LIMITS.LIST_MAX).map((item) => ({
      id: clamp(item.id, 60),
      category: clamp(item.category, 60),
      detail: clamp(item.detail, 400),
      quote: clamp(item.quote, 260),
    })),
    unclear: review.unclear.slice(0, BRIEF_LIMITS.LIST_MAX).map((item) => ({
      id: clamp(item.id, 60),
      category: clamp(item.category, 60),
      phrase: clamp(item.phrase, 160),
      issue: clamp(item.issue, 500),
    })),
    missing: review.missing.slice(0, BRIEF_LIMITS.LIST_MAX).map((item) => ({
      id: clamp(item.id, 60),
      category: clamp(item.category, 60),
      item: clamp(item.item, 140),
      explanation: clamp(item.explanation, 500),
    })),
    questions: review.questions.slice(0, BRIEF_LIMITS.LIST_MAX).map((q) => ({
      id: clamp(q.id, 60),
      priority: q.priority === 'high' ? ('high' as const) : ('medium' as const),
      relatedTo: clamp(q.relatedTo, 80),
      question: clamp(q.question, 400),
      reason: clamp(q.reason, 300),
    })),
    brief: {
      objective: clamp(review.brief.objective || 'To be confirmed', BRIEF_LIMITS.MEDIUM_TEXT_MAX),
      confirmedScope: clamp(review.brief.confirmedScope || 'To be confirmed', BRIEF_LIMITS.LONG_TEXT_MAX),
      deliverables: review.brief.deliverables.slice(0, BRIEF_LIMITS.DELIVERABLES_MAX).map((d) => ({
        id: clamp(d.id, 60),
        text: clamp(d.text, 240),
        done: Boolean(d.done),
      })),
      timeline: clamp(review.brief.timeline || 'To be confirmed', BRIEF_LIMITS.SHORT_TEXT_MAX),
      clientResponsibilities: clamp(
        review.brief.clientResponsibilities || 'To be confirmed',
        BRIEF_LIMITS.MEDIUM_TEXT_MAX
      ),
      freelancerResponsibilities: clamp(
        review.brief.freelancerResponsibilities || 'To be confirmed',
        BRIEF_LIMITS.MEDIUM_TEXT_MAX
      ),
      constraints: clamp(review.brief.constraints || 'To be confirmed', BRIEF_LIMITS.MEDIUM_TEXT_MAX),
      openQuestions: clamp(review.brief.openQuestions || 'To be confirmed', BRIEF_LIMITS.LONG_TEXT_MAX),
      definitionOfDone: clamp(review.brief.definitionOfDone || 'To be confirmed', BRIEF_LIMITS.MEDIUM_TEXT_MAX),
    },
  };
}

export async function listUserBriefs(ownerId: string): Promise<BriefReview[]> {
  const path = 'briefs';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      limit(50)
    );
    const snap = await getDocs(q);
    const rows: BriefReview[] = snap.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        id: docSnap.id,
        ownerId: data.ownerId,
        title: data.title || 'Untitled brief',
        originalRequest: data.originalRequest || '',
        analysisMode: data.analysisMode === 'example' ? 'example' : 'gemini',
        confirmed: Array.isArray(data.confirmed) ? data.confirmed : [],
        unclear: Array.isArray(data.unclear) ? data.unclear : [],
        missing: Array.isArray(data.missing) ? data.missing : [],
        questions: Array.isArray(data.questions) ? data.questions : [],
        brief: data.brief || {
          objective: 'To be confirmed',
          confirmedScope: 'To be confirmed',
          deliverables: [],
          timeline: 'To be confirmed',
          clientResponsibilities: 'To be confirmed',
          freelancerResponsibilities: 'To be confirmed',
          constraints: 'To be confirmed',
          openQuestions: 'To be confirmed',
          definitionOfDone: 'To be confirmed',
        },
        createdAt: formatTimestamp(data.createdAt),
        updatedAt: formatTimestamp(data.updatedAt),
      };
    });

    // Sort newest first in client memory to avoid needing a composite Firestore index
    return rows.sort((a, b) => {
      const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
      const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
      return tb - ta;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveBrief(ownerId: string, review: BriefReview): Promise<BriefReview> {
  const serialized = serializeBriefPayload(review);
  const isExisting = Boolean(review.id);
  const briefId = review.id || sanitizeId();
  const path = `briefs/${briefId}`;
  const ref = doc(db, 'briefs', briefId);

  try {
    if (isExisting) {
      await updateDoc(ref, {
        ...serialized,
        updatedAt: serverTimestamp(),
      });
      return {
        ...review,
        ...serialized,
        id: briefId,
        ownerId,
        updatedAt: new Date().toISOString(),
      };
    } else {
      await setDoc(ref, {
        ownerId,
        originalRequest: clamp(review.originalRequest, 12000),
        analysisMode: review.analysisMode === 'example' ? 'example' : 'gemini',
        ...serialized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const nowIso = new Date().toISOString();
      return {
        ...review,
        ...serialized,
        id: briefId,
        ownerId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }
  } catch (error) {
    handleFirestoreError(error, isExisting ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteBrief(briefId: string): Promise<void> {
  const path = `briefs/${briefId}`;
  try {
    await deleteDoc(doc(db, 'briefs', briefId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const LOCAL_HISTORY_KEY = 'briefready_local_history_v1';
const LOCAL_HISTORY_MAX = 40;

export function listLocalBriefs(): BriefReview[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as BriefReview[]).sort((a, b) => {
      const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
      const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
      return tb - ta;
    });
  } catch {
    return [];
  }
}

export function saveLocalBrief(review: BriefReview): BriefReview {
  const existingList = listLocalBriefs();
  const id = review.id && review.id.startsWith('local_') ? review.id : review.id || `local_${sanitizeId()}`;
  const nowIso = new Date().toISOString();
  const saved: BriefReview = {
    ...review,
    id,
    createdAt: review.createdAt || nowIso,
    updatedAt: nowIso,
  };
  const next = [saved, ...existingList.filter((item) => item.id !== id)].slice(0, LOCAL_HISTORY_MAX);
  try {
    window.localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors gracefully
  }
  return saved;
}

export function deleteLocalBrief(briefId: string): void {
  const next = listLocalBriefs().filter((item) => item.id !== briefId);
  try {
    window.localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors gracefully
  }
}

