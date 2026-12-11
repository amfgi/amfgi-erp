type FirstResultQuery = {
  /** The query result itself. A defaulted `data = []` must not be passed here. */
  data?: unknown;
  isUninitialized?: boolean;
  isLoading?: boolean;
  isFetching?: boolean;
  isError?: boolean;
  /** NextAuth is still resolving, so a skipped query is not a finished empty list. */
  sessionLoading?: boolean;
  /** The query is intentionally not running. That is not a load, unless the session is still resolving. */
  skipped?: boolean;
};

/** True only before this query has produced a result. A later refetch keeps the settled rows. */
export function isAwaitingFirstResult(query: FirstResultQuery): boolean {
  if (query.data !== undefined && query.data !== null) return false;
  if (query.isError) return false;
  if (query.sessionLoading) return true;
  if (query.skipped) return false;
  return Boolean(query.isUninitialized || query.isLoading || query.isFetching);
}
