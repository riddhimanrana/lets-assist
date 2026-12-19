export const TRUST_REVIEW_PAGE_SIZE = 25;
export const reviewFilters = [
  "pending",
  "approved",
  "declined",
  "all",
] as const;
export type TrustReviewFilter = (typeof reviewFilters)[number];
export type TrustReviewRequest = {
  status: TrustReviewFilter;
  page: number;
  search: string;
};
export type TrustReviewPage = {
  data: TrustedMember[];
  total: number;
  query: TrustReviewRequest;
};
export type TrustedMember = {
  id: string;
  user_id: string;
  status: boolean | null;
  created_at: string;
  email: string;
  name: string;
  reason: string;
  profiles: {
    id: string;
    full_name: string | null;
    email: string | null;
    avatar_url: string | null;
    username: string | null;
  } | null;
};

export const firstPendingPage: TrustReviewRequest = {
  status: "pending",
  page: 1,
  search: "",
};
