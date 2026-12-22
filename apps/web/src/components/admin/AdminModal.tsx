'use client';

import type { ReactNode } from 'react';
import { Modal } from '@/components/ui/Modal';
import { getAdminMessages } from '@/lib/i18n';

type Props = {
  open: boolean;
  titleId: string;
  title: string;
  onClose: () => void;
  closeLabel?: string;
  initialFocusId?: string;
  maxWidthClassName?: string;
  children: ReactNode;
};

/** Wrapper giữ hợp đồng AdminModal, dùng chung hộp thoại Neo-Brutalism ở ui/Modal. */
export function AdminModal({
  closeLabel = getAdminMessages().common.closeDialog,
  ...rest
}: Props) {
  return <Modal closeLabel={closeLabel} {...rest} />;
}
