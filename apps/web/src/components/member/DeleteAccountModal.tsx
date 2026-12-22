'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { Locale, Messages } from '@/lib/i18n';
import {
  deleteMemberAccount,
  formatMemberErrorMessage,
  getMemberMe,
  MemberApiError,
} from '@/lib/member/client';
import type { MemberDeleteResponse } from '@/lib/member/types';
import { MemberStatusBanner, PasswordField } from './MemberUiParts';

export function DeleteAccountModal({
  open,
  locale,
  m,
  onClose,
  onDeleted,
  onSessionUncertain,
}: {
  open: boolean;
  locale: Locale;
  m: Messages;
  onClose: () => void;
  onDeleted: (result: MemberDeleteResponse) => void;
  onSessionUncertain: () => void;
}) {
  const mm = m.member;
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleSafeClose() {
    if (submitting) return;
    setPassword('');
    setPasswordError(undefined);
    setSubmitError(null);
    onClose();
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || password.length === 0) return;

    setPasswordError(undefined);
    setSubmitError(null);
    setSubmitting(true);

    try {
      const result = await deleteMemberAccount({ password, locale });
      setPassword('');
      setSubmitting(false);
      onDeleted(result);
    } catch (err) {
      if (err instanceof MemberApiError) {
        if (err.status === 401) {
          // Phân biệt sai mật khẩu (phiên vẫn sống) với phiên đã hết hạn (T27 §4.7).
          try {
            await getMemberMe(locale);
            setPasswordError(mm.login.invalidCredentials);
          } catch (probeErr) {
            if (probeErr instanceof MemberApiError && probeErr.status === 401) {
              setPassword('');
              setSubmitting(false);
              onSessionUncertain();
              return;
            }
            setSubmitError(formatMemberErrorMessage(err, locale));
          }
          setSubmitting(false);
          return;
        }
        if (err.status === 400 && err.errors.some((f) => f.field === 'password')) {
          setPasswordError(mm.validation.passwordRequired);
          setSubmitting(false);
          return;
        }
        if (err.status !== 502) {
          setSubmitError(formatMemberErrorMessage(err, locale));
          setSubmitting(false);
          return;
        }
      }

      // Lỗi mạng / 502: tra lại trạng thái phiên trước khi giả định xóa chưa xảy ra (T27 §4.7).
      try {
        await getMemberMe(locale);
        setSubmitError(mm.common.requestFailed);
        setSubmitting(false);
      } catch (probeErr) {
        if (probeErr instanceof MemberApiError && probeErr.status === 401) {
          setPassword('');
          setSubmitting(false);
          onSessionUncertain();
          return;
        }
        setSubmitError(mm.common.connectionFailed);
        setSubmitting(false);
      }
    }
  }

  return (
    <Modal
      open={open}
      titleId="member-delete-modal-title"
      title={mm.account.deleteModalTitle}
      closeLabel={mm.common.closeDialog}
      initialFocusId="member-delete-password"
      onClose={handleSafeClose}
    >
      <p className="!m-0 font-body text-[15px] leading-[22px] text-black">
        {mm.account.deleteModalBody}
      </p>

      {submitError && <MemberStatusBanner tone="error" message={submitError} />}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <PasswordField
          id="member-delete-password"
          name="password"
          label={mm.account.deleteModalPasswordLabel}
          placeholder={mm.common.passwordPlaceholder}
          autoComplete="current-password"
          value={password}
          onChange={(val) => {
            setPassword(val);
            if (passwordError) setPasswordError(undefined);
          }}
          error={passwordError}
          disabled={submitting}
          m={mm.common}
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="danger"
            disabled={submitting || password.length === 0}
            aria-busy={submitting || undefined}
          >
            {submitting ? mm.account.deleteModalSubmitting : mm.account.deleteModalConfirm}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={handleSafeClose}
          >
            {mm.common.cancel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
