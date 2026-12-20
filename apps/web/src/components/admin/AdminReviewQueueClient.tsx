'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { AdminApiError } from '@/lib/admin/clientAuth';
import {
  ADMIN_STATUS_META,
  formatAdminDateTime,
  listReviewQueue,
  type AdminRecipeListItem,
} from '@/lib/admin/recipes';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { pickLocalizedName } from '@/lib/recipe/detail';

const PAGE_SIZE = 20;

export function AdminReviewQueueClient({ catalog }: { catalog: PublicCatalog | null }) {
  const [cuisineId, setCuisineId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [page, setPage] = useState(0);

  const [items, setItems] = useState<AdminRecipeListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestCounterRef = useRef(0);

  const triggerReload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const reqId = ++requestCounterRef.current;
    listReviewQueue({
      cuisineId: cuisineId || undefined,
      q: committedQuery || undefined,
      page,
      size: PAGE_SIZE,
    })
      .then((res) => {
        if (reqId !== requestCounterRef.current) return;
        setItems(res.items);
        setTotal(res.total);
        setLoadError(null);
      })
      .catch((err) => {
        if (reqId !== requestCounterRef.current) return;
        if (err instanceof AdminApiError && err.status === 401) {
          setLoadError('Phiên đăng nhập đã hết hạn. Đăng nhập lại rồi bấm Thử lại để tải hàng chờ.');
          return;
        }
        setLoadError(
          err instanceof AdminApiError && err.status === 400
            ? err.detail
            : 'Chưa tải được hàng chờ duyệt. Thử lại.',
        );
      })
      .finally(() => {
        if (reqId === requestCounterRef.current) {
          setLoading(false);
        }
      });
  }, [cuisineId, committedQuery, page, reloadNonce]);

  function handleSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setLoadError(null);
    setPage(0);
    setCommittedQuery(searchInput.trim());
    setReloadNonce((n) => n + 1);
  }

  function handleClearFilters() {
    setLoading(true);
    setLoadError(null);
    setCuisineId('');
    setSearchInput('');
    setCommittedQuery('');
    setPage(0);
    setReloadNonce((n) => n + 1);
  }

  const hasActiveFilters = Boolean(cuisineId || committedQuery);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pendingMeta = ADMIN_STATUS_META.pending_review;

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="!m-0 font-display text-xl leading-tight font-extrabold text-ink md:text-2xl">
            Hàng chờ duyệt
          </h1>
          <p className="!m-0 font-mono text-xs text-ink-muted">
            {loading
              ? 'Đang tải danh sách chờ duyệt…'
              : `${total} công thức đang chờ PO quyết định`}
          </p>
        </div>

        <Link
          href="/admin/recipes"
          className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-xs font-bold text-ink no-underline shadow-nb-sm hover:bg-paper sm:w-auto"
        >
          Tất cả công thức →
        </Link>
      </div>

      <form onSubmit={handleSearchSubmit} className="flex flex-col gap-3 lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:gap-0">
          <label htmlFor="admin-review-search" className="sr-only">
            Tìm theo tên món chờ duyệt
          </label>
          <input
            id="admin-review-search"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Tìm công thức chờ duyệt theo tên…"
            className="min-h-11 min-w-0 flex-1 rounded-nb border-3 border-ink bg-white px-3.5 py-2.5 text-base text-ink shadow-nb-sm focus-visible:shadow-nb sm:rounded-r-none"
          />
          <Button type="submit" variant="primary" className="sm:rounded-l-none sm:border-l-0">
            Tìm
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:w-auto">
          <label htmlFor="admin-review-cuisine-filter" className="sr-only">
            Lọc nhóm ẩm thực
          </label>
          <select
            id="admin-review-cuisine-filter"
            value={cuisineId}
            onChange={(e) => {
              setLoading(true);
              setLoadError(null);
              setCuisineId(e.target.value);
              setPage(0);
            }}
            className="min-h-11 w-full rounded-nb border-3 border-ink bg-white px-3 py-2.5 font-body text-sm font-bold text-ink shadow-nb-sm focus-visible:shadow-nb sm:w-[240px]"
          >
            <option value="">Nhóm ẩm thực: Tất cả</option>
            {(catalog?.cuisines ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {pickLocalizedName(c, 'vi') ?? c.id}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-ink bg-paper px-3.5 py-2 font-mono text-xs font-bold text-ink hover:bg-white"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      </form>

      {loading ? (
        <Card className="flex flex-col gap-3 p-4" aria-busy="true" aria-label="Đang tải hàng chờ">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-16 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse"
            />
          ))}
        </Card>
      ) : loadError ? (
        <Card>
          <ErrorState message={loadError} retryLabel="Thử lại" onRetry={triggerReload} />
        </Card>
      ) : items.length === 0 ? (
        <Card className="flex flex-col items-center gap-4 text-center">
          <EmptyState
            message={
              hasActiveFilters
                ? 'Không có công thức chờ duyệt phù hợp với bộ lọc hiện tại.'
                : 'Hiện không có công thức nào đang chờ duyệt.'
            }
          />
          {hasActiveFilters && (
            <Button type="button" variant="secondary" onClick={handleClearFilters}>
              Xóa bộ lọc
            </Button>
          )}
        </Card>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg lg:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b-3 border-black bg-yellow font-mono text-xs font-bold tracking-wider text-ink uppercase">
                  <th scope="col" className="px-4 py-3">
                    Công thức
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Nhóm
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Trạng thái
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Cập nhật
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-ink">
                {items.map((item) => (
                  <tr key={item.id} className="align-middle hover:bg-paper/45">
                    <td className="max-w-[300px] px-4 py-3">
                      <div className="font-display text-base leading-snug font-bold break-words text-ink">
                        {item.title}
                      </div>
                      <div className="font-mono text-xs break-all text-ink-muted">
                        {item.id} · v{item.version}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-ink">
                      {pickLocalizedName(item.cuisine, 'vi') ?? 'Chưa phân loại'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${pendingMeta.badgeClass}`}
                      >
                        {pendingMeta.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-muted">
                      {formatAdminDateTime(item.updatedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/review/${encodeURIComponent(item.id)}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-orange px-4 py-2 font-mono text-xs font-bold text-ink no-underline shadow-nb-sm hover:shadow-nb"
                      >
                        Xem &amp; duyệt →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y-2 divide-ink overflow-hidden rounded-nb border-3 border-ink bg-white shadow-nb-lg lg:hidden">
            {items.map((item) => (
              <article key={item.id} className="flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="!m-0 font-display text-base leading-snug font-extrabold break-words text-ink">
                      {item.title}
                    </h2>
                    <p className="!m-0 mt-0.5 font-mono text-xs break-all text-ink-muted">
                      {item.id} · v{item.version}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${pendingMeta.badgeClass}`}
                  >
                    {pendingMeta.label}
                  </span>
                </div>

                <p className="!m-0 font-mono text-xs text-ink-muted">
                  {pickLocalizedName(item.cuisine, 'vi') ?? 'Chưa phân loại'} ·{' '}
                  {formatAdminDateTime(item.updatedAt)}
                </p>

                <div>
                  <Link
                    href={`/admin/review/${encodeURIComponent(item.id)}`}
                    className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-orange px-4 py-2 font-mono text-xs font-bold text-ink no-underline shadow-nb-sm"
                  >
                    Xem &amp; duyệt →
                  </Link>
                </div>
              </article>
            ))}
          </div>

          {totalPages > 1 && (
            <nav
              aria-label="Phân trang hàng chờ duyệt"
              className="flex flex-wrap items-center justify-between gap-3 pt-1"
            >
              <p className="!m-0 font-mono text-xs text-ink-muted">
                Trang {page + 1} / {totalPages} · {total} công thức
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page === 0}
                  onClick={() => {
                    setLoading(true);
                    setLoadError(null);
                    setPage((p) => Math.max(0, p - 1));
                  }}
                  className="px-4 py-2 text-sm"
                >
                  ← Trang trước
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page + 1 >= totalPages}
                  onClick={() => {
                    setLoading(true);
                    setLoadError(null);
                    setPage((p) => p + 1);
                  }}
                  className="px-4 py-2 text-sm"
                >
                  Trang sau →
                </Button>
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
