'use client';

import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { MemberStatusBanner, PasswordField } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import type { Locale, Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, getMemberMe, loginMember } from '@/lib/member/client';
import { validateEmailField } from '@/lib/member/validation';
import type { PostVisibility } from '@/lib/posts/types';

export function resolveVisibilityRadioMove(
  key: string,
  currentIndex: number,
  total: number,
): number | null {
  if (total <= 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') {
    return (currentIndex + 1) % total;
  }
  if (key === 'ArrowLeft' || key === 'ArrowUp') {
    return (currentIndex - 1 + total) % total;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return total - 1;
  }
  return null;
}

export function formatPostTimestamp(iso: string, locale: Locale): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  try {
    return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ts));
  } catch {
    return iso;
  }
}

export function getVisibilityLabel(visibility: PostVisibility, m: Messages, short = false): string {
  const pv = m.posts.visibility;
  if (visibility === 'friends') return short ? pv.friendsShort : pv.friends;
  if (visibility === 'private') return pv.private;
  return pv.public;
}

export function PostVisibilityBadge({
  visibility,
  m,
}: {
  visibility: PostVisibility;
  m: Messages;
}) {
  const fillClass =
    visibility === 'friends'
      ? 'bg-lavender'
      : visibility === 'private'
        ? 'bg-yellow'
        : 'bg-white';
  return (
    <span
      data-post-visibility={visibility}
      className={`inline-flex items-center rounded-nb border-2 border-ink px-2.5 py-0.5 font-body text-xs font-semibold text-ink ${fillClass}`}
    >
      {getVisibilityLabel(visibility, m, true)}
    </span>
  );
}

export function VisibilitySelector({
  value,
  onChange,
  m,
  disabled = false,
  compact = false,
  error,
  errorId,
}: {
  value: PostVisibility;
  onChange: (next: PostVisibility) => void;
  m: Messages;
  disabled?: boolean;
  compact?: boolean;
  error?: string;
  errorId?: string;
}) {
  const pv = m.posts.visibility;
  const options: Array<{ id: PostVisibility; label: string; desc: string }> = [
    { id: 'public', label: pv.public, desc: pv.publicDesc },
    { id: 'friends', label: pv.friends, desc: pv.friendsDesc },
    { id: 'private', label: pv.private, desc: pv.privateDesc },
  ];
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIdx = Math.max(0, options.findIndex((opt) => opt.id === value));
  const activeDesc = options[activeIdx]?.desc ?? pv.publicDesc;

  function handleRadioKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (disabled) return;
    const nextIndex = resolveVisibilityRadioMove(e.key, index, options.length);
    if (nextIndex === null) return;
    e.preventDefault();
    const nextOption = options[nextIndex];
    if (!nextOption) return;
    onChange(nextOption.id);
    radioRefs.current[nextIndex]?.focus();
  }

  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
      aria-invalid={error ? true : undefined}
      aria-describedby={error && errorId ? errorId : undefined}
    >
      <legend className="p-0 font-body text-base font-bold text-ink">{pv.label}</legend>

      <div
        role="radiogroup"
        aria-label={pv.label}
        className={compact ? 'flex flex-col gap-2.5' : 'flex flex-wrap gap-2.5'}
      >
        {options.map((opt, idx) => {
          const selected = value === opt.id;
          return (
            <button
              key={opt.id}
              ref={(el) => {
                radioRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={idx === activeIdx ? 0 : -1}
              disabled={disabled}
              data-visibility-option={opt.id}
              onClick={() => onChange(opt.id)}
              onKeyDown={(e) => handleRadioKeyDown(e, idx)}
              className={[
                'min-h-11 cursor-pointer rounded-nb border-3 border-ink px-3.5 py-2 text-left font-body text-[15px] shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) focus-visible:shadow-nb disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted motion-reduce:transition-none',
                compact ? 'flex w-full flex-col gap-1' : 'inline-flex items-center',
                selected ? 'bg-yellow font-bold text-ink' : 'bg-white font-semibold text-ink hover:bg-paper',
              ].join(' ')}
            >
              <span>{selected ? `✓ ${opt.label}` : opt.label}</span>
              {compact && (
                <span className="text-[13px] font-normal text-ink-muted">{opt.desc}</span>
              )}
            </button>
          );
        })}
      </div>

      {!compact && <p className="!m-0 font-body text-sm text-ink-muted">{activeDesc}</p>}

      {error && errorId && (
        <p id={errorId} className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-ink">
          ⚠ {error}
        </p>
      )}
    </fieldset>
  );
}

export function DeletePostModal({
  open,
  m,
  submitting,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  m: Messages;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      titleId="delete-post-modal-title"
      title={m.posts.myPosts.deleteModalTitle}
      closeLabel={m.member.common.closeDialog}
      onClose={() => {
        if (!submitting) onClose();
      }}
      initialFocusId="delete-post-keep-btn"
    >
      <p className="!m-0 font-body text-[15px] leading-relaxed text-ink">{m.msg.m11}</p>
      {error && <MemberStatusBanner tone="error" message={error} />}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          variant="danger"
          disabled={submitting}
          aria-busy={submitting || undefined}
          data-testid="confirm-delete-post-btn"
          onClick={onConfirm}
        >
          {submitting ? m.posts.myPosts.deleteModalDeleting : m.posts.myPosts.deleteModalConfirm}
        </Button>
        <Button
          id="delete-post-keep-btn"
          type="button"
          variant="secondary"
          disabled={submitting}
          onClick={onClose}
        >
          {m.posts.myPosts.deleteModalKeep}
        </Button>
      </div>
    </Modal>
  );
}

export function ChangeVisibilityModal({
  open,
  initialVisibility,
  m,
  submitting,
  error,
  onClose,
  onSave,
}: {
  open: boolean;
  initialVisibility: PostVisibility;
  m: Messages;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (next: PostVisibility) => void;
}) {
  const [selected, setSelected] = useState<PostVisibility>(initialVisibility);

  return (
    <Modal
      open={open}
      titleId="change-visibility-modal-title"
      title={m.posts.myPosts.visibilityModalTitle}
      closeLabel={m.member.common.closeDialog}
      onClose={() => {
        if (!submitting) onClose();
      }}
      initialFocusId="change-visibility-save-btn"
    >
      <VisibilitySelector
        value={selected}
        onChange={setSelected}
        m={m}
        disabled={submitting}
        compact
      />
      {error && <MemberStatusBanner tone="error" message={error} />}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
        <Button
          id="change-visibility-save-btn"
          type="button"
          variant="primary"
          disabled={submitting}
          aria-busy={submitting || undefined}
          data-testid="save-visibility-btn"
          onClick={() => onSave(selected)}
        >
          {submitting ? m.posts.myPosts.visibilityModalSaving : m.posts.myPosts.visibilityModalSave}
        </Button>
        <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
          {m.member.common.cancel}
        </Button>
      </div>
    </Modal>
  );
}

export function MemberReauthModal({
  open,
  locale,
  m,
  onClose,
  onAuthenticated,
}: {
  open: boolean;
  locale: Locale;
  m: Messages;
  onClose: () => void;
  onAuthenticated: () => void;
}) {
  const { member, setMember } = useMemberSession();
  const [email, setEmail] = useState(member?.email ?? '');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);
    const errEmail = validateEmailField(email, m.member.validation);
    const errPassword = password.length === 0 ? m.member.validation.passwordRequired : undefined;
    setEmailError(errEmail);
    setPasswordError(errPassword);
    if (errEmail || errPassword) return;

    setSubmitting(true);
    try {
      await loginMember({ email: email.trim(), password, locale });
      try {
        const profile = await getMemberMe(locale);
        setMember(profile);
      } catch {
        // Ignore transient /me failure after login succeeded.
      }
      setPassword('');
      onAuthenticated();
    } catch (err) {
      setSubmitError(formatMemberErrorMessage(err, locale));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      titleId="member-reauth-modal-title"
      title={m.posts.editor.reauthModalTitle}
      closeLabel={m.member.common.closeDialog}
      onClose={() => {
        if (!submitting) onClose();
      }}
      initialFocusId="member-reauth-password"
    >
      <p className="!m-0 font-body text-[15px] leading-relaxed text-ink">
        {m.posts.editor.reauthModalBody}
      </p>
      {submitError && <MemberStatusBanner tone="error" message={submitError} />}
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
        <Input
          id="member-reauth-email"
          name="email"
          type="email"
          autoComplete="email"
          label={m.member.common.emailLabel}
          placeholder={m.member.common.emailPlaceholder}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (emailError) setEmailError(undefined);
          }}
          error={emailError}
          disabled={submitting}
        />
        <PasswordField
          id="member-reauth-password"
          name="password"
          label={m.member.common.passwordLabel}
          placeholder={m.member.common.passwordPlaceholder}
          autoComplete="current-password"
          value={password}
          onChange={(val) => {
            setPassword(val);
            if (passwordError) setPasswordError(undefined);
          }}
          error={passwordError}
          disabled={submitting}
          m={m.member.common}
        />
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Button
            type="submit"
            variant="primary"
            disabled={submitting}
            aria-busy={submitting || undefined}
          >
            {submitting ? m.posts.editor.reauthing : m.posts.editor.reauthSubmit}
          </Button>
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            {m.member.common.cancel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
