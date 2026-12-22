'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import type { MemberProfile } from '@/lib/member/types';

type MemberSessionContextValue = {
  member: MemberProfile | null;
  setMember: (next: MemberProfile | null) => void;
};

const MemberSessionContext = createContext<MemberSessionContextValue>({
  member: null,
  setMember: () => {},
});

export function MemberSessionProvider({
  initialMember,
  children,
}: {
  initialMember: MemberProfile | null;
  children?: ReactNode;
}) {
  const [member, setMember] = useState<MemberProfile | null>(initialMember);

  return (
    <MemberSessionContext.Provider value={{ member, setMember }}>
      {children}
    </MemberSessionContext.Provider>
  );
}

export function useMemberSession(): MemberSessionContextValue {
  return useContext(MemberSessionContext);
}
