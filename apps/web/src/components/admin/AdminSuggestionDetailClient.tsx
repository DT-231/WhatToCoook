'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AdminModal } from '@/components/admin/AdminModal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { formatAdminDateTime } from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import {
  MAX_SUGGESTION_NOTE_LENGTH,
  SuggestionAdminError,
  codePointLength,
  decideAdminSuggestion,
  getAdminSuggestionDetail,
  markAdminSuggestionObsolete,
  validDecisionNote,
  type AdminSuggestionDetail,
  type TargetSnapshot,
} from '@/lib/suggestions/client';

export function AdminSuggestionDetailClient({ id }: { id: string }) {
  const adm = getAdminMessages();
  const s = adm.suggestions;
  const uid = useId();

  const [data, setData] = useState<AdminSuggestionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [login, setLogin] = useState(false);
  const [message, setMessage] = useState('');

  const [decision, setDecision] = useState<'accept' | 'reject'>('accept');
  const [note, setNote] = useState('');
  const [modal, setModal] = useState<'accept' | 'reject' | 'obsolete' | null>(null);
  const [pending, setPending] = useState(false);
  const [alreadyExistsTarget, setAlreadyExistsTarget] = useState<TargetSnapshot | null>(null);

  const busyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    if (!pending && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      headingRef.current?.focus();
    }
  }, [pending]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const detail = await getAdminSuggestionDetail(id, signal);
        if (!signal?.aborted) {
          setData(detail);
        }
      } catch (err) {
        if (!signal?.aborted) {
          const is404 = err instanceof AdminApiError && err.status === 404;
          const is401 = err instanceof AdminApiError && err.status === 401;
          setError(is404 ? s.missing : s.detailLoadFailed);
          setLogin(is401);
          if (is404) setData(null);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [id, s.missing, s.detailLoadFailed],
  );

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => void load(abort.signal), 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [load]);

  async function executeConfirmedAction() {
    if (busyRef.current || !data || !modal) return;
    if (modal === 'reject' && !validDecisionNote(note, true)) {
      setError(s.invalidNote);
      setModal(null);
      return;
    }
    if (modal === 'accept' && !validDecisionNote(note, false)) {
      setError(s.invalidNote);
      setModal(null);
      return;
    }

    busyRef.current = true;
    setPending(true);
    setError('');
    setMessage('');

    try {
      if (modal === 'obsolete') {
        await markAdminSuggestionObsolete(id);
        setMessage(s.obsoleteMessage);
      } else {
        const result = await decideAdminSuggestion(id, {
          decision: modal,
          note: note.trim() ? note : undefined,
        });
        setMessage(
          modal === 'accept'
            ? formatMessage(s.acceptedMessage, {
                target: result.createdTargetId ?? data.targetId ?? result.approvedValue ?? id,
              })
            : s.rejectedMessage,
        );
      }
      setAlreadyExistsTarget(null);
      setModal(null);
      restoreFocusRef.current = true;
      await load();
    } catch (err) {
      const is401 = err instanceof AdminApiError && err.status === 401;
      setLogin(is401);
      if (err instanceof SuggestionAdminError && err.status === 409) {
        setModal(null);
        restoreFocusRef.current = true;
        if (err.code === 'STALE') {
          setError(s.staleConflict);
          await load();
        } else if (err.code === 'ALREADY_EXISTS') {
          setError(s.alreadyExistsConflict);
          setAlreadyExistsTarget(err.current);
        } else if (err.code === 'ALREADY_DECIDED') {
          setError(s.alreadyDecidedConflict);
          await load();
        } else {
          setError(err.detail || s.saveFailed);
          await load();
        }
      } else if (err instanceof AdminApiError && err.status === 404) {
        setData(null);
        setModal(null);
        restoreFocusRef.current = true;
        setError(s.missing);
      } else {
        setError(
          err instanceof AdminApiError && err.status === 400
            ? err.detail || s.invalidNote
            : s.saveFailed,
        );
      }
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  }

  const errorBlock = error && (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg p-3 text-sm text-ink wrap-anywhere"
    >
      <p className="!m-0 font-bold">⚠ {error}</p>
      {login && (
        <Link
          className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline"
          href={buildAdminLoginHref(`/admin/suggestions/${id}`, true)}
        >
          {s.login}
        </Link>
      )}
    </div>
  );

  const currentLangVal =
    data?.target && data.lang
      ? data.lang === 'en'
        ? data.target.nameEn
        : data.target.nameVi
      : null;

  return (
    <div className="flex min-w-0 flex-col gap-5 wrap-anywhere">
      <div>
        <Link
          href="/admin/suggestions"
          className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm"
        >
          {s.back}
        </Link>
      </div>

      <h1
        ref={headingRef}
        tabIndex={-1}
        className="!m-0 font-display text-2xl leading-tight font-extrabold text-black focus:outline-none md:text-3xl"
      >
        {s.detailTitle} #{id}
      </h1>

      {loading && (
        <p aria-busy="true" className="font-mono text-sm text-ink-muted">
          {s.loadingDetail}
        </p>
      )}

      {!modal && errorBlock}

      <p
        role="status"
        aria-live="polite"
        className={
          message
            ? '!m-0 rounded-nb border-3 border-black bg-green px-4 py-3 font-mono text-sm font-bold text-black'
            : 'sr-only'
        }
      >
        {message}
      </p>

      {data && (
        <>
          {data.stale && (
            <div
              role="status"
              data-testid="suggestion-stale-banner"
              className="flex items-start gap-2.5 rounded-nb border-3 border-black bg-yellow px-4 py-3 text-sm font-bold text-black"
            >
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black bg-white font-mono text-xs font-bold text-black"
              >
                !
              </span>
              <p className="!m-0 min-w-0 flex-1 wrap-anywhere">{s.staleWarning}</p>
            </div>
          )}

          {alreadyExistsTarget && (
            <Card
              data-testid="already-exists-current-card"
              className="flex flex-col gap-2 border-red bg-error-bg p-4"
            >
              <h2 className="!m-0 font-display text-lg font-bold text-black">{s.targetHeading}</h2>
              <p className="!m-0 font-mono text-xs text-ink wrap-anywhere">
                {s.idPrefix} {alreadyExistsTarget.id} ·{' '}
                {formatMessage(s.targetVersion, { version: alreadyExistsTarget.version })}
              </p>
              <p className="!m-0 text-sm text-black wrap-anywhere">
                <strong>{s.targetNameVi}</strong> {alreadyExistsTarget.nameVi}
              </p>
              <p className="!m-0 text-sm text-black wrap-anywhere">
                <strong>{s.targetNameEn}</strong> {alreadyExistsTarget.nameEn}
              </p>
            </Card>
          )}

          <Card className="flex min-w-0 flex-col gap-3 p-5 shadow-nb">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="!m-0 font-display text-lg font-bold text-black">
                {s.proposalHeading}
              </h2>
              <span className="inline-flex items-center rounded-nb border-2 border-black bg-yellow px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                {s.statusBadges[data.status]}
              </span>
            </div>

            <p className="!m-0 font-mono text-xs text-ink-muted">
              {s.kinds[data.kind]} · {formatAdminDateTime(data.createdAt)}
            </p>

            <p className="!m-0 text-sm text-black wrap-anywhere">
              <strong>{s.submitterLabel}</strong>{' '}
              {data.submitter?.displayName || s.deletedAccount}
            </p>

            <p className="!m-0 font-mono text-xs font-bold text-ink">
              {formatMessage(s.duplicateCount, { count: data.duplicateOpenCount })}
            </p>

            {data.kind === 'new_ingredient' ? (
              <div className="flex flex-col gap-1 rounded-nb border-2 border-black bg-paper p-3">
                <p className="!m-0 text-base font-bold text-black wrap-anywhere">
                  {s.viPrefix} {data.proposedValue}
                </p>
                {data.proposedValueEn && (
                  <p className="!m-0 text-sm text-black wrap-anywhere">
                    {s.enPrefix} {data.proposedValueEn}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="!m-0 text-base font-bold text-black wrap-anywhere">
                  {data.proposedValue}
                  {data.lang ? ` (${data.lang.toUpperCase()})` : ''}
                </p>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="rounded-nb border-2 border-black bg-paper p-3">
                    <p className="!m-0 font-mono text-xs font-bold text-ink-muted">
                      {data.baseVersion !== null
                        ? formatMessage(s.compareBaseLabel, { version: data.baseVersion })
                        : s.compareBaseLabelNoVersion}
                    </p>
                    <p className="!m-0 mt-1 text-sm font-bold text-black wrap-anywhere">
                      {data.baseValue ?? '—'}
                    </p>
                  </div>
                  <div className="rounded-nb border-2 border-black bg-white p-3">
                    <p className="!m-0 font-mono text-xs font-bold text-ink-muted">
                      {data.target
                        ? formatMessage(s.compareCurrentLabel, { version: data.target.version })
                        : s.compareCurrentMissing}
                    </p>
                    <p className="!m-0 mt-1 text-sm font-bold text-black wrap-anywhere">
                      {currentLangVal ?? s.compareCurrentMissing}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {data.approvedValue && (
              <p className="!m-0 rounded-nb border-2 border-black bg-green/30 px-3 py-2 text-sm text-black wrap-anywhere">
                <strong>{s.approvedValueLabel}</strong> {data.approvedValue}
              </p>
            )}

            {data.decisionNote && (
              <p className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-black wrap-anywhere">
                <strong>{s.decisionNoteLabel}</strong> {data.decisionNote}
              </p>
            )}
          </Card>

          <Card className="flex min-w-0 flex-col gap-2 p-5 shadow-nb">
            <h2 className="!m-0 font-display text-lg font-bold text-black">{s.targetHeading}</h2>
            {data.target ? (
              <>
                <p className="!m-0 font-mono text-xs text-ink-muted wrap-anywhere">
                  {s.idPrefix} {data.target.id} ·{' '}
                  {formatMessage(s.targetVersion, { version: data.target.version })}
                </p>
                <p className="!m-0 text-sm text-black wrap-anywhere">
                  <strong>{s.targetNameVi}</strong> {data.target.nameVi}
                </p>
                <p className="!m-0 text-sm text-black wrap-anywhere">
                  <strong>{s.targetNameEn}</strong> {data.target.nameEn}
                </p>
              </>
            ) : (
              <p className="!m-0 text-sm text-ink-muted">{s.targetNone}</p>
            )}
          </Card>

          {data.status === 'open' && (
            <Card className="flex min-w-0 flex-col gap-4 p-5 shadow-nb-lg">
              <h2 className="!m-0 font-display text-lg font-bold text-black">
                {s.decisionHeading}
              </h2>

              <form
                aria-busy={pending}
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (busyRef.current) return;
                  if (!validDecisionNote(note, decision === 'reject')) {
                    setError(s.invalidNote);
                    return;
                  }
                  setError('');
                  setModal(decision);
                }}
              >
                <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                  <legend className="mb-1 font-mono text-xs font-bold text-ink-muted uppercase">
                    {s.decisionLegend}
                  </legend>
                  {(['accept', 'reject'] as const).map((choice) => (
                    <label
                      key={choice}
                      className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-nb border-2 border-black px-3 py-2 font-mono text-sm font-bold text-black ${
                        decision === choice ? 'bg-yellow' : 'bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`${uid}-decision`}
                        checked={decision === choice}
                        disabled={pending}
                        onChange={() => {
                          if (!busyRef.current) {
                            setDecision(choice);
                            setError('');
                          }
                        }}
                        className="size-11 shrink-0 cursor-pointer accent-black"
                      />
                      <span>{choice === 'accept' ? s.acceptOption : s.rejectOption}</span>
                    </label>
                  ))}
                </fieldset>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${uid}-note`} className="font-body text-sm font-bold text-black">
                    {decision === 'reject' ? s.noteLabelReject : s.noteLabelAccept}
                  </label>
                  <textarea
                    id={`${uid}-note`}
                    rows={3}
                    value={note}
                    readOnly={pending}
                    aria-describedby={`${uid}-note-count`}
                    onChange={(e) => {
                      setNote(e.target.value);
                      if (error) setError('');
                    }}
                    className="min-h-11 w-full rounded-nb border-3 border-ink bg-white p-3 text-base text-black shadow-nb-sm"
                  />
                  <p id={`${uid}-note-count`} className="!m-0 font-mono text-xs text-ink-muted">
                    {formatMessage(s.noteCounter, {
                      count: codePointLength(note),
                      max: MAX_SUGGESTION_NOTE_LENGTH,
                    })}
                  </p>
                </div>

                <div className="flex flex-wrap gap-3">
                  <Button type="submit" variant="primary" aria-disabled={pending}>
                    {s.submitDecision}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    aria-disabled={pending}
                    data-testid="mark-obsolete-button"
                    onClick={() => {
                      if (!busyRef.current) {
                        setError('');
                        setModal('obsolete');
                      }
                    }}
                  >
                    {s.markObsolete}
                  </Button>
                </div>
              </form>
            </Card>
          )}
        </>
      )}

      {!data && !loading && (
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            onClick={() => {
              setError('');
              void load();
            }}
          >
            {s.retry}
          </Button>
          <Link
            href="/admin/suggestions"
            className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-sm font-bold text-black no-underline"
          >
            {s.back}
          </Link>
        </div>
      )}

      <AdminModal
        open={modal !== null}
        titleId={`${uid}-confirm-title`}
        title={
          modal === 'obsolete'
            ? s.confirmObsoleteTitle
            : modal === 'reject'
              ? s.confirmRejectTitle
              : s.confirmAcceptTitle
        }
        onClose={() => {
          if (!busyRef.current) setModal(null);
        }}
      >
        <p className="!m-0 text-sm text-ink">
          {modal === 'obsolete'
            ? s.confirmObsoleteBody
            : modal === 'reject'
              ? s.confirmRejectBody
              : s.confirmAcceptBody}
        </p>
        {errorBlock}
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            variant="primary"
            aria-busy={pending}
            aria-disabled={pending}
            onClick={() => void executeConfirmedAction()}
          >
            {pending ? s.submitting : s.confirm}
          </Button>
          <Button
            type="button"
            variant="secondary"
            aria-disabled={pending}
            onClick={() => {
              if (!busyRef.current) setModal(null);
            }}
          >
            {s.cancel}
          </Button>
        </div>
      </AdminModal>
    </div>
  );
}
