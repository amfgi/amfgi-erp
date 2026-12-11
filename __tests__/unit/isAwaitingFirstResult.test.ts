import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';

describe('isAwaitingFirstResult', () => {
  it('waits while the query has not produced a result', () => {
    expect(isAwaitingFirstResult({ data: undefined, isUninitialized: true })).toBe(true);
    expect(isAwaitingFirstResult({ data: undefined, isLoading: true })).toBe(true);
    expect(isAwaitingFirstResult({ data: undefined, isFetching: true })).toBe(true);
    expect(isAwaitingFirstResult({ data: undefined, sessionLoading: true })).toBe(true);
  });

  it('keeps a settled result, including a real empty list, during a later refetch', () => {
    expect(isAwaitingFirstResult({ data: [], isFetching: true, isLoading: false })).toBe(false);
    expect(isAwaitingFirstResult({ data: { items: [] }, isFetching: true })).toBe(false);
    expect(isAwaitingFirstResult({ data: { rows: [{ id: '1' }] }, isFetching: true })).toBe(false);
  });

  it('does not spin when a query is skipped after the session is ready', () => {
    expect(isAwaitingFirstResult({ data: undefined, isUninitialized: true, skipped: true })).toBe(false);
    expect(
      isAwaitingFirstResult({ data: undefined, isUninitialized: true, skipped: true, sessionLoading: true }),
    ).toBe(true);
  });

  it('does not treat an error as a loading state', () => {
    expect(isAwaitingFirstResult({ data: undefined, isError: true, isFetching: false })).toBe(false);
    expect(isAwaitingFirstResult({ data: [], isError: true, isFetching: true })).toBe(false);
  });
});
