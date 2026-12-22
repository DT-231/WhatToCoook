export type MemberProfile = {
  email: string;
  displayName: string;
};

export type MemberAcceptedResponse = {
  messageCode: string;
};

export type MemberDeleteResponse = {
  deleted: boolean;
  notificationSent: boolean;
};

export type MemberCsrfResponse = {
  headerName?: string;
  token?: string;
};
