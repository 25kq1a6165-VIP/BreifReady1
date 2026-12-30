import { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signOut,
  sendEmailVerification,
  type User,
} from 'firebase/auth';
import {
  Menu,
  Loader2,
  ArrowRight,
  RotateCcw,
  Check,
  Copy,
  AlertCircle,
  MailCheck,
  FileSearch,
  Edit3,
  BookOpen,
  Download,
  History,
  FileText,
} from 'lucide-react';
import { auth } from './lib/firebase';
import {
  ensureUserProfile,
  listUserBriefs,
  saveBrief,
  deleteBrief,
  listLocalBriefs,
  saveLocalBrief,
  deleteLocalBrief,
} from './lib/briefStorage';
import {
  formatBriefAsMarkdown,
  formatQuestionsAsText,
  downloadBriefFile,
} from './lib/briefExport';
import {
  BRIEF_LIMITS,
  EXAMPLE_REQUEST,
  buildExampleDemoReview,
  type BriefReview,
  type EditableBrief,
} from './types/brief';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar } from './components/Sidebar';
import { RequestReviewView } from './components/RequestReviewView';
import { BriefEditor } from './components/BriefEditor';
import { Toast, type ToastState } from './components/Toast';

type WorkspaceTab = 'review' | 'brief';

function BriefReadyWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [guestMode, setGuestMode] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [savedBriefs, setSavedBriefs] = useState<BriefReview[]>([]);
  const [loadingBriefs, setLoadingBriefs] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [requestInput, setRequestInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStage, setAnalyzeStage] = useState('');
  const [analyzeError, setAnalyzeError] = useState<{ message: string; canUseExample: boolean } | null>(null);

  const [activeReview, setActiveReview] = useState<BriefReview | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('review');
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [briefCopied, setBriefCopied] = useState(false);
  const [questionsCopied, setQuestionsCopied] = useState(false);
  const [sendingVerification, setSendingVerification] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', message: string) => {
    setToast({ id: Date.now(), kind, message });
  }, []);

  const loadBriefsForUser = useCallback(async (uid: string, emailVerified: boolean) => {
    const localItems = listLocalBriefs();
    if (!emailVerified) {
      setSavedBriefs(localItems);
      return;
    }
    setLoadingBriefs(true);
    try {
      const cloudItems = await listUserBriefs(uid);
      const merged = [...cloudItems, ...localItems].sort((a, b) => {
        const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
        const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
        return tb - ta;
      });
      setSavedBriefs(merged);
    } catch {
      setSavedBriefs(localItems);
      showToast('error', 'Could not load cloud history. Showing reviews saved on this device.');
    } finally {
      setLoadingBriefs(false);
    }
  }, [showToast]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setGuestMode(false);
        setDemoMode(false);
        if (nextUser.emailVerified) {
          void ensureUserProfile(nextUser).catch(() => {
            // Non-blocking profile sync
          });
        }
        void loadBriefsForUser(nextUser.uid, nextUser.emailVerified);
      } else {
        setSavedBriefs(listLocalBriefs());
      }
    });
    return unsubscribe;
  }, [loadBriefsForUser]);

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      setActiveReview(null);
      setRequestInput('');
      setInputError(null);
      setAnalyzeError(null);
      setIsDirty(false);
      setGuestMode(false);
      showToast('success', 'Signed out of BriefReady.');
    } catch {
      showToast('error', 'Unable to sign out right now. Please try again.');
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    setSendingVerification(true);
    try {
      await sendEmailVerification(user);
      showToast('success', 'Verification email sent. Check your inbox and spam folder.');
    } catch {
      showToast('error', 'Could not send verification email right now. Please wait a minute and try again.');
    } finally {
      setSendingVerification(false);
    }
  };

  const handleRefreshVerification = async () => {
    if (!user) return;
    try {
      await user.reload();
      setUser(auth.currentUser);
      if (auth.currentUser?.emailVerified) {
        await ensureUserProfile(auth.currentUser);
        await loadBriefsForUser(auth.currentUser.uid, true);
        showToast('success', 'Email verified. Reviews will now sync to your account.');
      } else {
        showToast('error', 'Your email is not verified yet. Please click the link in your inbox.');
      }
    } catch {
      showToast('error', 'Could not check verification status. Please try again.');
    }
  };

  const handleLoadExample = () => {
    setRequestInput(EXAMPLE_REQUEST);
    setInputError(null);
    setAnalyzeError(null);
  };

  const persistReviewInBackground = (freshReview: BriefReview) => {
    if (user && user.emailVerified) {
      void saveBrief(user.uid, freshReview)
        .then((saved) => {
          setActiveReview((curr) =>
            curr && curr.originalRequest === freshReview.originalRequest && !curr.id
              ? saved
              : curr
          );
          setSavedBriefs((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
          setIsDirty(false);
        })
        .catch(() => {
          const localSaved = saveLocalBrief(freshReview);
          setActiveReview((curr) =>
            curr && curr.originalRequest === freshReview.originalRequest && !curr.id
              ? localSaved
              : curr
          );
          setSavedBriefs((prev) => [localSaved, ...prev.filter((item) => item.id !== localSaved.id)]);
          setIsDirty(false);
        });
    } else {
      const localSaved = saveLocalBrief(freshReview);
      setActiveReview(localSaved);
      setSavedBriefs((prev) => [localSaved, ...prev.filter((item) => item.id !== localSaved.id)]);
      setIsDirty(false);
    }
  };

  const handleReviewRequest = async () => {
    const trimmed = requestInput.trim();
    if (!trimmed) {
      setInputError('Paste a client project request first, or select Load example to try one.');
      return;
    }
    if (trimmed.length < BRIEF_LIMITS.REQUEST_MIN) {
      setInputError('Please enter at least 5 characters so there is enough wording to review.');
      return;
    }

    setInputError(null);
    setAnalyzeError(null);
    setAnalyzeStage('Reading client request…');
    setAnalyzing(true);

    try {
      const response = await fetch('/api/analyze/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestText: trimmed }),
      });

      const contentType = response.headers.get('content-type') || '';

      if (!response.ok && !contentType.includes('text/event-stream')) {
        const data = await response.json().catch(() => null);
        const message =
          data && typeof data.error === 'string'
            ? data.error
            : 'Unable to review this request right now. Please try again.';
        setAnalyzeError({
          message,
          canUseExample: trimmed.toLowerCase() === EXAMPLE_REQUEST.toLowerCase(),
        });
        return;
      }

      let freshReview: BriefReview | null = null;
      let streamError: string | null = null;

      if (response.body && contentType.includes('text/event-stream')) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const chunks = buffer.split('\n\n');
          buffer = chunks.pop() || '';

          for (const chunk of chunks) {
            let eventName = 'message';
            let dataLine = '';
            for (const line of chunk.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              if (line.startsWith('data:')) dataLine += line.slice(5).trim();
            }
            if (!dataLine) continue;
            try {
              const payload = JSON.parse(dataLine);
              if (eventName === 'stage' && typeof payload?.message === 'string') {
                setAnalyzeStage(payload.message);
              } else if (eventName === 'result') {
                freshReview = payload as BriefReview;
              } else if (eventName === 'error' && typeof payload?.error === 'string') {
                streamError = payload.error;
              }
            } catch {
              // Ignore malformed partial frame
            }
          }
        }
      } else {
        const data = await response.json().catch(() => null);
        if (response.ok && data) {
          freshReview = data as BriefReview;
        } else {
          streamError = data?.error || 'Unable to review this request right now.';
        }
      }

      if (streamError || !freshReview) {
        setAnalyzeError({
          message: streamError || 'Unable to review this request right now. Please try again.',
          canUseExample: trimmed.toLowerCase() === EXAMPLE_REQUEST.toLowerCase(),
        });
        return;
      }

      // Render immediately before saving to cloud/device history in background
      setActiveReview(freshReview);
      setActiveTab('review');
      setIsDirty(false);
      showToast('success', 'Review ready and saved to history.');
      persistReviewInBackground(freshReview);
    } catch {
      setAnalyzeError({
        message: 'Could not reach the review server. Check your connection and try again.',
        canUseExample: trimmed.toLowerCase() === EXAMPLE_REQUEST.toLowerCase(),
      });
    } finally {
      setAnalyzing(false);
      setAnalyzeStage('');
    }
  };

  const handleOpenExampleWalkthrough = () => {
    setAnalyzeError(null);
    const localSaved = saveLocalBrief(buildExampleDemoReview());
    setActiveReview(localSaved);
    setSavedBriefs((prev) => [localSaved, ...prev.filter((item) => item.id !== localSaved.id)]);
    setActiveTab('review');
    setIsDirty(false);
    showToast('success', 'Opened example walkthrough (demo mode, saved to history).');
  };

  const handleNewReview = () => {
    setActiveReview(null);
    setRequestInput('');
    setInputError(null);
    setAnalyzeError(null);
    setIsDirty(false);
    setActiveTab('review');
  };

  const handleSelectBrief = (brief: BriefReview) => {
    setActiveReview(brief);
    setRequestInput(brief.originalRequest);
    setInputError(null);
    setAnalyzeError(null);
    setIsDirty(false);
    setActiveTab('review');
  };

  const handleUpdateTitle = (title: string) => {
    setActiveReview((prev) => (prev ? { ...prev, title } : prev));
    setIsDirty(true);
  };

  const handleUpdateBrief = (patch: Partial<EditableBrief>) => {
    setActiveReview((prev) =>
      prev ? { ...prev, brief: { ...prev.brief, ...patch } } : prev
    );
    setIsDirty(true);
  };

  const handleCopyBrief = async () => {
    if (!activeReview) return;
    try {
      await navigator.clipboard.writeText(formatBriefAsMarkdown(activeReview));
      setBriefCopied(true);
      showToast('success', 'Brief copied to clipboard.');
      window.setTimeout(() => setBriefCopied(false), 2200);
    } catch {
      showToast('error', 'Clipboard access was blocked. Select and copy manually.');
    }
  };

  const handleCopyQuestions = async () => {
    if (!activeReview) return;
    try {
      await navigator.clipboard.writeText(formatQuestionsAsText(activeReview));
      setQuestionsCopied(true);
      showToast('success', 'Clarification questions copied.');
      window.setTimeout(() => setQuestionsCopied(false), 2200);
    } catch {
      showToast('error', 'Clipboard access was blocked. Select and copy manually.');
    }
  };

  const handleSaveBrief = async () => {
    if (!activeReview) return;
    setIsSaving(true);
    try {
      if (user && user.emailVerified) {
        const wasLocal = Boolean(activeReview.id?.startsWith('local_'));
        const toSave: BriefReview = wasLocal ? { ...activeReview, id: undefined } : activeReview;
        const saved = await saveBrief(user.uid, toSave);
        if (wasLocal && activeReview.id) {
          deleteLocalBrief(activeReview.id);
        }
        setActiveReview(saved);
        setIsDirty(false);
        setSavedBriefs((prev) => {
          const rest = prev.filter((item) => item.id !== saved.id && item.id !== activeReview.id);
          return [saved, ...rest];
        });
        showToast('success', 'Saved to your account history.');
      } else {
        const localSaved = saveLocalBrief(activeReview);
        setActiveReview(localSaved);
        setIsDirty(false);
        setSavedBriefs((prev) => [localSaved, ...prev.filter((item) => item.id !== localSaved.id)]);
        showToast('success', 'Saved to history on this device.');
      }
    } catch {
      showToast('error', 'Could not save this brief right now. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteBrief = async (briefId: string) => {
    try {
      if (briefId.startsWith('local_')) {
        deleteLocalBrief(briefId);
      } else {
        await deleteBrief(briefId);
      }
      setSavedBriefs((prev) => prev.filter((b) => b.id !== briefId));
      if (activeReview?.id === briefId) {
        setActiveReview((prev) => (prev ? { ...prev, id: undefined, ownerId: undefined } : prev));
        setIsDirty(true);
      }
      showToast('success', 'Review removed from history.');
    } catch {
      showToast('error', 'Could not delete this review right now.');
    }
  };

  // Auth loading state
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FAF9F5] flex flex-col items-center justify-center gap-3 p-6">
        <span className="font-display text-2xl font-semibold text-[#172026]">BriefReady</span>
        <div className="flex items-center gap-2 text-sm text-[#4E5B65]">
          <Loader2 className="w-4 h-4 animate-spin text-[#0F6A63]" />
          <span>Checking your session…</span>
        </div>
      </div>
    );
  }

  const handleEnterDemo = () => {
    setDemoMode(true);
    setGuestMode(true);
    const existingLocal = listLocalBriefs();
    if (existingLocal.length === 0) {
      const sample = saveLocalBrief(buildExampleDemoReview());
      setSavedBriefs([sample]);
      setActiveReview(sample);
      setRequestInput(sample.originalRequest);
      setActiveTab('review');
      setIsDirty(false);
    } else {
      setSavedBriefs(existingLocal);
    }
    showToast('success', 'Entered demo workspace (saved on this device).');
  };

  const handleExitDemoOrGuest = () => {
    setDemoMode(false);
    setGuestMode(false);
  };

  // Signed-out auth entry screen
  if (!user && !guestMode) {
    return (
      <AuthScreen
        onContinueAsGuest={() => {
          setDemoMode(false);
          setGuestMode(true);
        }}
        onEnterDemo={handleEnterDemo}
      />
    );
  }

  const canSaveToCloud = Boolean(user && user.emailVerified);

  return (
    <div className="min-h-screen bg-[#FAF9F5] flex">
      <Sidebar
        user={user}
        demoMode={demoMode}
        canSyncCloud={Boolean(user && user.emailVerified)}
        briefs={savedBriefs}
        activeBriefId={activeReview?.id}
        loadingBriefs={loadingBriefs}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onNewReview={handleNewReview}
        onSelectBrief={handleSelectBrief}
        onDeleteBrief={handleDeleteBrief}
        onSignOut={handleSignOut}
        onRequestSignIn={handleExitDemoOrGuest}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean workspace top bar */}
        <header className="sticky top-0 z-20 bg-[#FAF9F5]/95 backdrop-blur-sm border-b border-[#E5E1D8]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open saved briefs menu"
                className="lg:hidden p-2 -ml-2 rounded-lg text-[#4E5B65] hover:bg-[#F3F1EB]"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="font-display text-lg font-medium text-[#172026] truncate">
                {activeReview ? activeReview.title : 'New project review'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeReview && (
                <>
                  <button
                    type="button"
                    onClick={handleNewReview}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium text-[#4E5B65] hover:text-[#172026] hover:bg-[#F3F1EB] rounded-lg whitespace-nowrap transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Review another request</span>
                    <span className="sm:hidden">New</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadBriefFile(activeReview, 'md')}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium text-[#172026] bg-white border border-[#D0CAC0] hover:bg-[#F3F1EB] rounded-lg whitespace-nowrap transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-[#4E5B65]" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyBrief}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium text-white bg-[#0F6A63] hover:bg-[#0B534E] rounded-lg whitespace-nowrap transition-colors"
                  >
                    {briefCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy brief</span>
                      </>
                    )}
                  </button>
                </>
              )}
              {!user && (
                <button
                  type="button"
                  onClick={() => setGuestMode(false)}
                  className="px-3 py-2 min-h-[38px] text-xs font-medium text-[#172026] border border-[#D0CAC0] bg-white hover:bg-[#F3F1EB] rounded-lg whitespace-nowrap transition-colors"
                >
                  Sign in
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
          {/* Email verification notice for newly created email/password accounts */}
          {user && !user.emailVerified && (
            <div className="bg-[#FDF5E6] border border-[#E8CD9E] rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm text-[#6E3F05]">
                <MailCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#8C520A]" />
                <p className="leading-snug">
                  Verify your email address (<strong>{user.email}</strong>) to save and sync your
                  briefs securely.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={sendingVerification}
                  className="px-3 py-1.5 text-xs font-medium text-[#6E3F05] border border-[#D7B374] bg-white rounded-md hover:bg-[#FAF9F5] whitespace-nowrap"
                >
                  {sendingVerification ? 'Sending…' : 'Resend link'}
                </button>
                <button
                  type="button"
                  onClick={handleRefreshVerification}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#8C520A] rounded-md hover:bg-[#6E3F05] whitespace-nowrap"
                >
                  I’ve verified
                </button>
              </div>
            </div>
          )}

          {!activeReview ? (
            /* Input state */
            <div className="max-w-3xl mx-auto space-y-8 pt-2 sm:pt-6">
              <div className="space-y-3">
                <h1 className="font-display text-3xl sm:text-4xl font-medium tracking-tight text-[#172026] text-balance">
                  Review a client request before work begins.
                </h1>
                <p className="text-base text-[#4E5B65] leading-relaxed">
                  Paste an email, message, or rough note below. BriefReady quotes what is confirmed,
                  flags vague wording, lists missing decisions, and prepares an editable brief.
                </p>

                {/* Ready-to-use demo prompts for freelancers */}
                <div className="pt-2 space-y-2.5">
                  <p className="text-xs font-medium text-[#6C7881]">
                    Try a demo prompt — click any sample to fill the box below:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      {
                        label: 'Website build',
                        text: EXAMPLE_REQUEST,
                      },
                      {
                        label: 'Landing page redesign',
                        text: "Need a clean redesign of our landing page with a contact form ASAP. We'll send the logo later.",
                      },
                      {
                        label: 'Booking app',
                        text: 'Build a simple booking app for our salon with reminders. Keep it modern and affordable.',
                      },
                    ].map((demo) => (
                      <button
                        key={demo.label}
                        type="button"
                        onClick={() => {
                          setRequestInput(demo.text);
                          setInputError(null);
                          setAnalyzeError(null);
                          document.getElementById('project-request-input')?.focus();
                        }}
                        className="text-left p-3.5 rounded-lg bg-[#F3F1EB] border border-[#E5E1D8] hover:border-[#0F6A63] hover:bg-white transition-colors space-y-1 group"
                      >
                        <span className="block text-xs font-semibold text-[#0F6A63]">
                          {demo.label}
                        </span>
                        <span className="block text-xs text-[#4E5B65] leading-relaxed">
                          “{demo.text}”
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-[#E5E1D8] rounded-xl p-6 space-y-5">
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <label
                      htmlFor="project-request-input"
                      className="text-sm font-semibold text-[#172026]"
                    >
                      Project request
                    </label>
                    <button
                      type="button"
                      onClick={handleLoadExample}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F6A63] hover:text-[#0B534E] underline underline-offset-4 decoration-[#B9DCD8] transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Load example</span>
                    </button>
                  </div>

                  <textarea
                    id="project-request-input"
                    rows={8}
                    maxLength={BRIEF_LIMITS.REQUEST_MAX}
                    value={requestInput}
                    onChange={(e) => {
                      setRequestInput(e.target.value);
                      if (inputError) setInputError(null);
                    }}
                    placeholder="Paste a client request here—for example, an email asking for a website, redesign, app feature, or landing page…"
                    className={`w-full px-4 py-3.5 text-[15px] text-[#172026] leading-relaxed bg-[#FAF9F5] border rounded-lg resize-y focus:bg-white placeholder:text-[#8E989F] transition-colors ${
                      inputError ? 'border-[#8C2F39]' : 'border-[#D0CAC0] focus:border-[#0F6A63]'
                    }`}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {inputError ? (
                      <p role="alert" className="text-[#8C2F39] font-medium">
                        {inputError}
                      </p>
                    ) : (
                      <p className="text-[#6C7881]">
                        Unstated details are kept as missing—never invented as facts.
                      </p>
                    )}
                    <span className="text-[#6C7881] font-mono-tabular">
                      {requestInput.length.toLocaleString()} / {BRIEF_LIMITS.REQUEST_MAX.toLocaleString()}
                    </span>
                  </div>
                </div>

                {analyzeError && (
                  <div
                    role="alert"
                    className="p-4 rounded-lg bg-[#FBF1F2] border border-[#E7C3C7] text-sm text-[#6E232B] space-y-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#8C2F39]" />
                      <p className="leading-relaxed">{analyzeError.message}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      <button
                        type="button"
                        onClick={handleReviewRequest}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#8C2F39] hover:bg-[#70242D] rounded-md"
                      >
                        Try again
                      </button>
                      {analyzeError.canUseExample && (
                        <button
                          type="button"
                          onClick={handleOpenExampleWalkthrough}
                          className="px-3 py-1.5 text-xs font-medium text-[#6E232B] bg-white border border-[#E7C3C7] hover:bg-[#FAF9F5] rounded-md"
                        >
                          Open example walkthrough (demo mode, not live AI)
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleReviewRequest}
                      disabled={analyzing}
                      className="inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] text-sm font-medium text-white bg-[#0F6A63] hover:bg-[#0B534E] disabled:opacity-70 rounded-lg transition-colors"
                    >
                      {analyzing ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>{analyzeStage || 'Reviewing request…'}</span>
                        </>
                      ) : (
                        <>
                          <span>Review request</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>

                    {requestInput && !analyzing && (
                      <button
                        type="button"
                        onClick={() => {
                          setRequestInput('');
                          setInputError(null);
                          setAnalyzeError(null);
                        }}
                        className="px-3 py-2 text-sm text-[#6C7881] hover:text-[#172026] transition-colors"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {!user && (
                    <span className="text-xs text-[#6C7881]">
                      Saved on this device · sign in to sync across devices
                    </span>
                  )}
                </div>
              </div>

              {/* Recent reviews history directly visible on main screen */}
              {savedBriefs.length > 0 && (
                <section className="space-y-3 pt-2 border-t border-[#E5E1D8]">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#172026]">
                      <History className="w-4 h-4 text-[#0F6A63]" />
                      <h2>Previous reviews</h2>
                      <span className="text-xs font-mono-tabular font-normal text-[#6C7881]">
                        ({savedBriefs.length})
                      </span>
                    </div>
                  </div>
                  <ul className="divide-y divide-[#E5E1D8] bg-white border border-[#E5E1D8] rounded-xl overflow-hidden">
                    {savedBriefs.slice(0, 5).map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#FAF9F5] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectBrief(item)}
                          className="flex-1 min-w-0 text-left flex items-start gap-2.5"
                        >
                          <FileText className="w-4 h-4 text-[#0F6A63] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#172026] truncate">
                              {item.title}
                            </p>
                            <p className="text-xs text-[#6C7881] tabular-nums">
                              {item.confirmed.length} confirmed · {item.unclear.length} unclear ·{' '}
                              {item.missing.length} missing
                              {item.updatedAt
                                ? ` · ${new Date(item.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                                : ''}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadBriefFile(item, 'md')}
                          title="Download review (.md)"
                          aria-label={`Download ${item.title}`}
                          className="p-2 rounded-lg text-[#4E5B65] hover:text-[#0F6A63] hover:bg-[#ECF5F4] shrink-0 transition-colors"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Quiet three-part explanation */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-2 border-t border-[#E5E1D8]">
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-[#0F6A63]">Confirmed</h2>
                  <p className="text-xs text-[#4E5B65] leading-relaxed">
                    Lists only details explicitly written in the request, each with a verbatim quote.
                  </p>
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-[#8C520A]">Unclear</h2>
                  <p className="text-xs text-[#4E5B65] leading-relaxed">
                    Flags words like “modern,” “simple,” or “ASAP” and notes the open decision.
                  </p>
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-[#8C2F39]">Missing</h2>
                  <p className="text-xs text-[#4E5B65] leading-relaxed">
                    Calls out unstated pages, features, content, dates, and sign-off criteria.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            /* Review & Editable Brief workspace */
            <div className="space-y-6">
              {/* Header metadata & workspace view switch */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div
                  role="tablist"
                  aria-label="Workspace view"
                  className="inline-flex items-center gap-1 p-1 bg-[#F3F1EB] border border-[#E5E1D8] rounded-lg self-start"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'review'}
                    onClick={() => setActiveTab('review')}
                    className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-md whitespace-nowrap transition-colors ${
                      activeTab === 'review'
                        ? 'bg-white text-[#172026] shadow-xs'
                        : 'text-[#4E5B65] hover:text-[#172026]'
                    }`}
                  >
                    <FileSearch className="w-4 h-4" />
                    <span>Review & questions</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'brief'}
                    onClick={() => setActiveTab('brief')}
                    className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-md whitespace-nowrap transition-colors ${
                      activeTab === 'brief'
                        ? 'bg-white text-[#172026] shadow-xs'
                        : 'text-[#4E5B65] hover:text-[#172026]'
                    }`}
                  >
                    <Edit3 className="w-4 h-4" />
                    <span>Editable brief</span>
                  </button>
                </div>

                <div className="text-xs text-[#6C7881] flex flex-wrap items-center gap-2">
                  <span>
                    {activeReview.analysisMode === 'example'
                      ? 'Example walkthrough (demo mode, not live AI)'
                      : 'Reviewed from pasted request'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeReview.id
                      ? isDirty
                        ? 'Unsaved edits'
                        : activeReview.id.startsWith('local_')
                          ? 'Saved on this device'
                          : 'Saved to history'
                      : 'Not yet saved'}
                  </span>
                </div>
              </div>

              {activeTab === 'review' ? (
                <RequestReviewView
                  review={activeReview}
                  isDirty={isDirty}
                  isSaving={isSaving}
                  onSaveReview={handleSaveBrief}
                  onCopyQuestions={handleCopyQuestions}
                  questionsCopied={questionsCopied}
                  onJumpToBrief={() => setActiveTab('brief')}
                />
              ) : (
                <BriefEditor
                  review={activeReview}
                  isDirty={isDirty}
                  isSaving={isSaving}
                  canSaveToCloud={canSaveToCloud}
                  briefCopied={briefCopied}
                  questionsCopied={questionsCopied}
                  onUpdateTitle={handleUpdateTitle}
                  onUpdateBrief={handleUpdateBrief}
                  onCopyBrief={handleCopyBrief}
                  onCopyQuestions={handleCopyQuestions}
                  onSaveBrief={handleSaveBrief}
                />
              )}
            </div>
          )}
        </main>
      </div>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BriefReadyWorkspace />
    </ErrorBoundary>
  );
}
