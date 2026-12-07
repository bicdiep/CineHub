import { useCallback, useEffect, useState } from 'react';
import { Button } from '../../shared/components/Button/Button.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { formatVnd } from '../../shared/utils/format.js';
import {
  datetimeLocalToVietnamIso,
  formatVietnamDateTime,
  getAdminPricing,
  HISTORY_PAGE_SIZE,
  listAdminPriceHistory,
  parsePricingAdminError,
  PRICE_STATUS_DISPLAY,
  SEAT_TYPES,
  TICKET_TYPE_ICONS,
  TICKET_TYPE_LABELS,
  toVietnamDateTimeLocalInput,
  updateAdminPricingBatch,
  updateAdminSeatTypePrice,
  validatePriceDraft,
} from './pricingAdminApi.js';
import type {
  PriceHistoryEntry,
  PricingOverview,
  SeatTypeCode,
  TicketPriceItem,
} from './pricingAdminApi.js';

interface Props {
  onSessionExpired: () => void;
}

type PricingTab = 'CURRENT' | 'SCHEDULED' | 'HISTORY';
type HistoryFilter = 'ALL' | SeatTypeCode;
type EffectiveMode = 'IMMEDIATE' | 'SCHEDULED';

interface BatchRowDraft {
  seatType: SeatTypeCode;
  priceInput: string;
  descriptionInput: string;
}

const QUICK_DELTAS = [-10_000, 10_000, 20_000, 50_000] as const;

function stripNonDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

function formatDigitsWithDots(digits: string): string {
  const clean = stripNonDigits(digits);
  if (!clean) return '';
  return clean.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function tryFormatPreviewVnd(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  try {
    return formatVnd(trimmed);
  } catch {
    return null;
  }
}

function formatPriceDelta(currentRaw: string | null, nextRaw: string): string | null {
  if (!currentRaw || !/^\d+$/.test(nextRaw.trim())) return null;
  const cur = Number(currentRaw);
  const nxt = Number(nextRaw.trim());
  if (!Number.isFinite(cur) || !Number.isFinite(nxt) || cur === nxt) return null;
  const diff = nxt - cur;
  const sign = diff > 0 ? '+' : '-';
  return `${sign}${formatVnd(String(Math.abs(diff)))}`;
}

export function TicketPricingPanel({ onSessionExpired }: Props) {
  const [activeTab, setActiveTab] = useState<PricingTab>('CURRENT');
  const [policyOpen, setPolicyOpen] = useState(false);

  const [overview, setOverview] = useState<PricingOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState('');

  const [historyItems, setHistoryItems] = useState<PriceHistoryEntry[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('ALL');
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState('');

  // Single-card modal editor state (UC18 Basic Flow steps 3-6)
  const [editingItem, setEditingItem] = useState<TicketPriceItem | null>(null);
  const [priceInput, setPriceInput] = useState('');
  const [descriptionInput, setDescriptionInput] = useState('');
  const [effectiveMode, setEffectiveMode] = useState<EffectiveMode>('IMMEDIATE');
  const [effectiveLocal, setEffectiveLocal] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{
    price?: string;
    description?: string;
    effectiveFrom?: string;
  }>({});
  const [submitError, setSubmitError] = useState('');
  const [saving, setSaving] = useState(false);

  // Batch modal editor state (PUT /api/v1/admin/pricing)
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchDrafts, setBatchDrafts] = useState<BatchRowDraft[]>([]);
  const [batchEffectiveMode, setBatchEffectiveMode] = useState<EffectiveMode>('IMMEDIATE');
  const [batchEffectiveLocal, setBatchEffectiveLocal] = useState('');
  const [batchRowErrors, setBatchRowErrors] = useState<
    Partial<Record<SeatTypeCode, { price?: string; description?: string }>>
  >({});
  const [batchDateError, setBatchDateError] = useState('');
  const [batchSubmitError, setBatchSubmitError] = useState('');
  const [savingBatch, setSavingBatch] = useState(false);

  const [toast, setToast] = useState<{
    id: number;
    message: string;
    variant: 'success' | 'error' | 'warning' | 'info';
  } | null>(null);

  const showToast = useCallback(
    (message: string, variant: 'success' | 'error' | 'warning' | 'info') => {
      setToast((prev) => ({ id: (prev?.id ?? 0) + 1, message, variant }));
    },
    [],
  );

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const refreshOverview = useCallback(async () => {
    setLoadingOverview(true);
    setOverviewError('');
    try {
      const data = await getAdminPricing();
      setOverview(data);
    } catch (err) {
      const parsed = parsePricingAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      setOverviewError(parsed.message);
    } finally {
      setLoadingOverview(false);
    }
  }, [onSessionExpired]);

  const refreshHistory = useCallback(
    async (filter: HistoryFilter, page: number) => {
      setLoadingHistory(true);
      setHistoryError('');
      try {
        const res = await listAdminPriceHistory({
          seatType: filter,
          page,
          size: HISTORY_PAGE_SIZE,
        });
        setHistoryItems(res.items);
        setHistoryTotal(res.totalItems);
      } catch (err) {
        const parsed = parsePricingAdminError(err);
        if (parsed.isSessionExpired) {
          onSessionExpired();
          return;
        }
        setHistoryError(parsed.message);
      } finally {
        setLoadingHistory(false);
      }
    },
    [onSessionExpired],
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshOverview(), refreshHistory(historyFilter, historyPage)]);
    showToast('Đã đồng bộ bảng giá và lịch sử mới nhất.', 'info');
  }, [historyFilter, historyPage, refreshHistory, refreshOverview, showToast]);

  useEffect(() => {
    let active = true;
    getAdminPricing()
      .then((data) => {
        if (!active) return;
        setOverview(data);
        setOverviewError('');
      })
      .catch((err: unknown) => {
        if (!active) return;
        const parsed = parsePricingAdminError(err);
        if (parsed.isSessionExpired) {
          onSessionExpired();
          return;
        }
        setOverviewError(parsed.message);
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });
    return () => {
      active = false;
    };
  }, [onSessionExpired]);

  useEffect(() => {
    let active = true;
    listAdminPriceHistory({
      seatType: historyFilter,
      page: historyPage,
      size: HISTORY_PAGE_SIZE,
    })
      .then((res) => {
        if (!active) return;
        setHistoryItems(res.items);
        setHistoryTotal(res.totalItems);
        setHistoryError('');
      })
      .catch((err: unknown) => {
        if (!active) return;
        const parsed = parsePricingAdminError(err);
        if (parsed.isSessionExpired) {
          onSessionExpired();
          return;
        }
        setHistoryError(parsed.message);
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [historyFilter, historyPage, onSessionExpired]);

  useEffect(() => {
    if (!editingItem && !batchOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingItem && !saving) setEditingItem(null);
      if (batchOpen && !savingBatch) setBatchOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editingItem, batchOpen, saving, savingBatch]);

  function openSingleEditor(item: TicketPriceItem, mode: EffectiveMode = 'IMMEDIATE') {
    setBatchOpen(false);
    setEditingItem(item);
    setPriceInput(item.price ?? '');
    setDescriptionInput(item.description ?? '');
    setEffectiveMode(mode);
    setEffectiveLocal(toVietnamDateTimeLocalInput());
    setFieldErrors({});
    setSubmitError('');
  }

  function openBatchEditor() {
    if (!overview) return;
    setEditingItem(null);
    setBatchDrafts(
      overview.ticketTypes.map((t) => ({
        seatType: t.seatType,
        priceInput: t.price ?? '',
        descriptionInput: t.description ?? '',
      })),
    );
    setBatchEffectiveMode('IMMEDIATE');
    setBatchEffectiveLocal(toVietnamDateTimeLocalInput());
    setBatchRowErrors({});
    setBatchDateError('');
    setBatchSubmitError('');
    setBatchOpen(true);
  }

  function jumpToSeatHistory(seatType: SeatTypeCode) {
    setActiveTab('HISTORY');
    if (historyFilter !== seatType || historyPage !== 1) {
      setLoadingHistory(true);
      setHistoryFilter(seatType);
      setHistoryPage(1);
    }
  }

  function applyQuickDelta(delta: number) {
    const base = /^\d+$/.test(priceInput.trim())
      ? Number(priceInput.trim())
      : Number(editingItem?.price ?? 0);
    const next = Math.max(1000, base + delta);
    setPriceInput(String(next));
    if (fieldErrors.price) {
      setFieldErrors((prev) => ({ ...prev, price: undefined }));
    }
  }

  async function handleSaveSingle(event: React.FormEvent) {
    event.preventDefault();
    if (!editingItem) return;

    const validation = validatePriceDraft({
      priceInput,
      descriptionInput,
      effectiveMode,
      effectiveLocal,
    });

    if (!validation.valid) {
      setFieldErrors({
        price: validation.priceError,
        description: validation.descriptionError,
        effectiveFrom: validation.effectiveFromError,
      });
      setSubmitError('');
      return;
    }

    setFieldErrors({});
    setSubmitError('');
    setSaving(true);
    try {
      await updateAdminSeatTypePrice(editingItem.seatType, {
        price: validation.parsedPrice!,
        description: validation.parsedDescription,
        effectiveFrom: validation.parsedEffectiveIso,
      });
      const label = TICKET_TYPE_LABELS[editingItem.seatType];
      const formatted = formatVnd(String(validation.parsedPrice!));
      const msg =
        effectiveMode === 'SCHEDULED' && validation.parsedEffectiveIso
          ? `Đã lên lịch giá vé ${label} (${formatted}) áp dụng từ ${formatVietnamDateTime(validation.parsedEffectiveIso)}.`
          : `Đã cập nhật giá vé ${label} thành ${formatted}.`;
      setEditingItem(null);
      showToast(msg, 'success');
      if (historyPage === 1) {
        await Promise.all([refreshOverview(), refreshHistory(historyFilter, 1)]);
      } else {
        setHistoryPage(1);
        await refreshOverview();
      }
    } catch (err) {
      const parsed = parsePricingAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      setSubmitError(parsed.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveBatch(event: React.FormEvent) {
    event.preventDefault();
    const nextRowErrors: Partial<Record<SeatTypeCode, { price?: string; description?: string }>> =
      {};
    let hasError = false;
    const payloadPrices: Array<{
      seatType: SeatTypeCode;
      price: number;
      description?: string | null;
    }> = [];

    for (const draft of batchDrafts) {
      const res = validatePriceDraft({
        priceInput: draft.priceInput,
        descriptionInput: draft.descriptionInput,
        effectiveMode: 'IMMEDIATE',
        effectiveLocal: '',
      });
      if (res.priceError || res.descriptionError) {
        hasError = true;
        nextRowErrors[draft.seatType] = {
          price: res.priceError,
          description: res.descriptionError,
        };
      } else {
        payloadPrices.push({
          seatType: draft.seatType,
          price: res.parsedPrice!,
          description: res.parsedDescription,
        });
      }
    }

    let nextDateError = '';
    let effectiveFromIso: string | null = null;
    if (batchEffectiveMode === 'SCHEDULED') {
      const iso = datetimeLocalToVietnamIso(batchEffectiveLocal);
      if (!iso) {
        nextDateError = 'Vui lòng chọn ngày và giờ áp dụng hợp lệ.';
        hasError = true;
      } else if (new Date(iso).getTime() < Date.now() - 60_000) {
        nextDateError = 'Thời điểm áp dụng giá mới không được nằm trong quá khứ.';
        hasError = true;
      } else {
        effectiveFromIso = iso;
      }
    }

    setBatchRowErrors(nextRowErrors);
    setBatchDateError(nextDateError);
    setBatchSubmitError('');
    if (hasError) return;

    setSavingBatch(true);
    try {
      const updated = await updateAdminPricingBatch({
        prices: payloadPrices,
        effectiveFrom: effectiveFromIso,
      });
      setOverview(updated);
      setBatchOpen(false);
      showToast(
        effectiveFromIso
          ? `Đã lên lịch cập nhật bảng giá 3 loại vé áp dụng từ ${formatVietnamDateTime(effectiveFromIso)}.`
          : 'Đã cập nhật đồng loạt bảng giá cho cả 3 loại vé.',
        'success',
      );
      if (historyPage === 1) {
        await refreshHistory(historyFilter, 1);
      } else {
        setHistoryPage(1);
      }
    } catch (err) {
      const parsed = parsePricingAdminError(err);
      if (parsed.isSessionExpired) {
        onSessionExpired();
        return;
      }
      setBatchSubmitError(parsed.message);
    } finally {
      setSavingBatch(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(historyTotal / HISTORY_PAGE_SIZE));
  const pricePreview = tryFormatPreviewVnd(priceInput);
  const priceDelta = editingItem ? formatPriceDelta(editingItem.price, priceInput) : null;
  const upcomingCount = overview?.upcomingPrices.length ?? 0;

  return (
    <section className="pricing-panel" aria-labelledby="pricing-mgmt-heading">
      {/* Compact Command Header */}
      <header className="pricing-command-bar">
        <div className="pricing-command-title">
          <h1 id="pricing-mgmt-heading" className="pricing-page-title">
            Quản lý Giá vé
          </h1>
          <p className="pricing-page-subtitle">
            Điều chỉnh giá theo hạng ghế, hẹn giờ áp dụng và theo dõi lịch sử thay đổi.
          </p>
        </div>

        <div className="pricing-toolbar" role="toolbar" aria-label="Thao tác nhanh bảng giá">
          <button
            type="button"
            className="pricing-icon-btn is-primary"
            disabled={loadingOverview || !overview || saving}
            onClick={openBatchEditor}
          >
            <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 3l9 4.5-9 4.5-9-4.5L12 3zm-9 9l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Sửa đồng loạt</span>
          </button>

          <button
            type="button"
            className={`pricing-icon-btn ${policyOpen ? 'is-active' : ''}`}
            aria-expanded={policyOpen}
            onClick={() => setPolicyOpen((v) => !v)}
            title="Xem quy tắc bảo toàn giá vé UC18"
          >
            <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
              <line
                x1="12"
                y1="10"
                x2="12"
                y2="16"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="12" cy="7" r="1" fill="currentColor" />
            </svg>
            <span>Quy tắc</span>
          </button>

          <button
            type="button"
            className="pricing-icon-btn is-square"
            disabled={loadingOverview || loadingHistory}
            onClick={() => void refreshAll()}
            aria-label="Làm mới dữ liệu giá vé"
            title="Làm mới dữ liệu"
          >
            <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </header>

      {policyOpen && (
        <div className="notice notice-info pricing-snapshot-notice" role="note">
          <strong>Nguyên tắc bảo toàn giá vé (UC18):</strong> Mức giá mới chỉ áp dụng cho lượt chọn
          ghế sau thời điểm hiệu lực. Ghế đang giữ (10 phút) và vé đã bán luôn giữ nguyên giá tại
          thời điểm giữ/mua.
        </div>
      )}

      {/* Workspace Segmented Tabs */}
      <div className="pricing-tabs" role="tablist" aria-label="Chế độ xem giá vé">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'CURRENT'}
          className={`pricing-tab-btn ${activeTab === 'CURRENT' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('CURRENT')}
        >
          <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle cx="7" cy="7" r="1.5" fill="currentColor" />
          </svg>
          <span>Bảng giá hiện hành</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'SCHEDULED'}
          className={`pricing-tab-btn ${activeTab === 'SCHEDULED' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('SCHEDULED')}
        >
          <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
            <rect
              x="3"
              y="4"
              width="18"
              height="18"
              rx="2"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
            <line
              x1="16"
              y1="2"
              x2="16"
              y2="6"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="8"
              y1="2"
              x2="8"
              y2="6"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line x1="3" y1="10" x2="21" y2="10" stroke="currentColor" strokeWidth="2" />
          </svg>
          <span>Lịch sắp áp dụng</span>
          {upcomingCount > 0 && <span className="pricing-tab-badge">{upcomingCount}</span>}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'HISTORY'}
          className={`pricing-tab-btn ${activeTab === 'HISTORY' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('HISTORY')}
        >
          <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
            <polyline
              points="12 7 12 12 15 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <span>Lịch sử thay đổi</span>
          {historyTotal > 0 && <span className="pricing-tab-badge">{historyTotal}</span>}
        </button>
      </div>

      {/* Tab 1: Active Pricing Cards */}
      {activeTab === 'CURRENT' && (
        <>
          {loadingOverview ? (
            <div className="pricing-card center-note" role="status">
              Đang tải bảng giá vé hiện hành…
            </div>
          ) : overviewError ? (
            <div className="notice notice-error" role="alert">
              <strong>
                <span aria-hidden="true">(!) </span>
                {overviewError}
              </strong>
              <div className="pricing-retry-wrap">
                <Button type="button" variant="outline" onClick={() => void refreshOverview()}>
                  Thử tải lại
                </Button>
              </div>
            </div>
          ) : (
            overview && (
              <ul className="pricing-cards-grid" aria-label="Bảng giá vé theo loại ghế">
                {overview.ticketTypes.map((item) => {
                  const upcomingForType = overview.upcomingPrices.filter(
                    (u) => u.seatType === item.seatType,
                  );
                  const typeClass =
                    item.seatType === 'VIP'
                      ? 'is-vip'
                      : item.seatType === 'COUPLE'
                        ? 'is-couple'
                        : 'is-standard';

                  return (
                    <li key={item.seatTypeId} className="pricing-card pricing-type-card">
                      <div className="pricing-type-top">
                        <span className={`pricing-type-pill ${typeClass}`}>
                          <span aria-hidden="true">{TICKET_TYPE_ICONS[item.seatType]} </span>
                          {TICKET_TYPE_LABELS[item.seatType]}
                        </span>
                        <span className="pricing-code-tag">{item.seatType}</span>
                      </div>

                      <div className="pricing-amount-block">
                        <span className="pricing-amount-label">Giá đang áp dụng</span>
                        <strong className="pricing-amount-value">
                          {item.price !== null ? formatVnd(item.price) : 'Chưa cấu hình'}
                        </strong>
                      </div>

                      <p className="pricing-type-desc">
                        {item.description ?? 'Chưa có mô tả cho loại vé này.'}
                      </p>

                      <div className="pricing-compact-meta">
                        <span>
                          Hiệu lực:{' '}
                          <strong>
                            {item.effectiveFrom ? formatVietnamDateTime(item.effectiveFrom) : '—'}
                          </strong>
                        </span>
                        {item.updatedByName && <span>Bởi {item.updatedByName}</span>}
                      </div>

                      {upcomingForType.length > 0 && (
                        <button
                          type="button"
                          className="pricing-upcoming-chip is-clickable"
                          onClick={() => setActiveTab('SCHEDULED')}
                        >
                          <span aria-hidden="true">◷ </span>
                          Sắp áp dụng: <strong>{formatVnd(upcomingForType[0]!.price)}</strong> (
                          {formatVietnamDateTime(upcomingForType[0]!.effectiveFrom)})
                        </button>
                      )}

                      {/* Icon Action Bar per Seat Type */}
                      <div
                        className="pricing-card-actions"
                        role="group"
                        aria-label={`Thao tác cho ${TICKET_TYPE_LABELS[item.seatType]}`}
                      >
                        <button
                          type="button"
                          className="pricing-action-icon is-edit"
                          onClick={() => openSingleEditor(item, 'IMMEDIATE')}
                        >
                          <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span>Sửa giá</span>
                        </button>

                        <button
                          type="button"
                          className="pricing-action-icon"
                          onClick={() => openSingleEditor(item, 'SCHEDULED')}
                          title={`Lên lịch đổi giá ${TICKET_TYPE_LABELS[item.seatType]}`}
                        >
                          <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                            <circle
                              cx="12"
                              cy="12"
                              r="9"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            />
                            <polyline
                              points="12 7 12 12 15 14"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                            />
                          </svg>
                          <span>Lên lịch</span>
                        </button>

                        <button
                          type="button"
                          className="pricing-action-icon is-square"
                          onClick={() => jumpToSeatHistory(item.seatType)}
                          aria-label={`Xem lịch sử ${TICKET_TYPE_LABELS[item.seatType]}`}
                          title="Xem lịch sử thay đổi"
                        >
                          <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          )}
        </>
      )}

      {/* Tab 2: Scheduled Upcoming Prices */}
      {activeTab === 'SCHEDULED' && (
        <div className="pricing-card">
          <div className="pricing-history-header">
            <div>
              <h2 className="pricing-section-title">Lịch giá vé sắp áp dụng ({upcomingCount})</h2>
              <p className="pricing-hint-text">
                Các mức giá đã được lên lịch tự động kích hoạt theo giờ Việt Nam (+07:00).
              </p>
            </div>
            <button
              type="button"
              className="pricing-icon-btn is-primary"
              disabled={!overview}
              onClick={openBatchEditor}
            >
              <svg className="pricing-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                <line
                  x1="12"
                  y1="5"
                  x2="12"
                  y2="19"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <line
                  x1="5"
                  y1="12"
                  x2="19"
                  y2="12"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span>Lên lịch đồng loạt</span>
            </button>
          </div>

          {!overview || overview.upcomingPrices.length === 0 ? (
            <p className="center-note pricing-hint-text" role="status">
              Hiện chưa có lịch thay đổi giá vé nào. Bạn có thể bấm biểu tượng{' '}
              <strong>Lên lịch</strong> ở từng loại ghế.
            </p>
          ) : (
            <ul className="pricing-upcoming-list">
              {overview.upcomingPrices.map((up) => (
                <li key={up.id} className="pricing-upcoming-item">
                  <span>
                    <span aria-hidden="true">◷ </span>
                    <strong>{TICKET_TYPE_LABELS[up.seatType]}</strong>:{' '}
                    <strong>{formatVnd(up.price)}</strong> — hiệu lực từ{' '}
                    {formatVietnamDateTime(up.effectiveFrom)}
                  </span>
                  <span className="pricing-upcoming-author">Tạo bởi: {up.createdByName}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Tab 3: Price Change History */}
      {activeTab === 'HISTORY' && (
        <div className="pricing-card pricing-history-card">
          <div className="pricing-history-header">
            <div>
              <h2 className="pricing-section-title">Lịch sử thay đổi giá vé</h2>
              <p className="pricing-hint-text">
                Lưu vết đầy đủ người cập nhật và thời điểm áp dụng (UC18).
              </p>
            </div>
            <div
              className="pricing-filter-chips"
              role="group"
              aria-label="Lọc lịch sử theo loại vé"
            >
              <button
                type="button"
                className={`pricing-chip ${historyFilter === 'ALL' ? 'is-selected' : ''}`}
                aria-pressed={historyFilter === 'ALL'}
                onClick={() => {
                  if (historyFilter !== 'ALL') {
                    setLoadingHistory(true);
                    setHistoryFilter('ALL');
                    setHistoryPage(1);
                  }
                }}
              >
                Tất cả
              </button>
              {SEAT_TYPES.map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`pricing-chip ${historyFilter === st ? 'is-selected' : ''}`}
                  aria-pressed={historyFilter === st}
                  onClick={() => {
                    if (historyFilter !== st) {
                      setLoadingHistory(true);
                      setHistoryFilter(st);
                      setHistoryPage(1);
                    }
                  }}
                >
                  {TICKET_TYPE_LABELS[st]}
                </button>
              ))}
            </div>
          </div>

          {loadingHistory ? (
            <p className="center-note" role="status">
              Đang tải lịch sử giá vé…
            </p>
          ) : historyError ? (
            <div className="notice notice-error" role="alert">
              <strong>
                <span aria-hidden="true">(!) </span>
                {historyError}
              </strong>
              <div className="pricing-retry-wrap">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void refreshHistory(historyFilter, historyPage)}
                >
                  Thử tải lại
                </Button>
              </div>
            </div>
          ) : historyItems.length === 0 ? (
            <p className="center-note pricing-hint-text" role="status">
              Chưa có bản ghi lịch sử giá vé nào phù hợp bộ lọc.
            </p>
          ) : (
            <>
              <div className="pricing-table-scroll">
                <table className="pricing-history-table">
                  <thead>
                    <tr>
                      <th scope="col">Loại vé</th>
                      <th scope="col">Giá vé</th>
                      <th scope="col">Hiệu lực từ</th>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">Người cập nhật</th>
                      <th scope="col">Thời gian lưu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyItems.map((entry) => {
                      const statusDisplay = PRICE_STATUS_DISPLAY[entry.status];
                      return (
                        <tr key={entry.id}>
                          <td>
                            <strong>{TICKET_TYPE_LABELS[entry.seatType]}</strong>
                          </td>
                          <td className="pricing-td-num">
                            <strong>{formatVnd(entry.price)}</strong>
                          </td>
                          <td className="pricing-td-num">
                            {formatVietnamDateTime(entry.effectiveFrom)}
                          </td>
                          <td>
                            <span className={`pricing-status-badge ${statusDisplay.className}`}>
                              <span aria-hidden="true">{statusDisplay.icon} </span>
                              {statusDisplay.label}
                            </span>
                          </td>
                          <td>{entry.createdByName}</td>
                          <td className="pricing-td-num">
                            {formatVietnamDateTime(entry.createdAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div
                className="pricing-pagination"
                role="navigation"
                aria-label="Phân trang lịch sử giá"
              >
                <span className="pricing-pagination-info">
                  Trang {historyPage} / {totalPages} ({historyTotal} bản ghi)
                </span>
                <div className="pricing-pagination-btns">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={historyPage <= 1 || loadingHistory}
                    onClick={() => {
                      setLoadingHistory(true);
                      setHistoryPage((p) => Math.max(1, p - 1));
                    }}
                  >
                    ← Trước
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={historyPage >= totalPages || loadingHistory}
                    onClick={() => {
                      setLoadingHistory(true);
                      setHistoryPage((p) => Math.min(totalPages, p + 1));
                    }}
                  >
                    Sau →
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Modal 1: Single Seat Type Editor */}
      {editingItem && (
        <div
          className="pricing-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-price-heading"
          onClick={() => !saving && setEditingItem(null)}
        >
          <form
            className="pricing-modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSaveSingle(e)}
            noValidate
          >
            <div className="pricing-editor-header">
              <div>
                <h2 id="edit-price-heading" className="pricing-section-title">
                  {TICKET_TYPE_LABELS[editingItem.seatType]} ({editingItem.seatType})
                </h2>
                <p className="pricing-hint-text">
                  Giá hiện hành:{' '}
                  <strong>
                    {editingItem.price !== null ? formatVnd(editingItem.price) : 'Chưa cấu hình'}
                  </strong>
                  {priceDelta && (
                    <span className="pricing-delta-badge">Chênh lệch: {priceDelta}</span>
                  )}
                </p>
              </div>
              <button
                type="button"
                className="pricing-modal-close"
                disabled={saving}
                onClick={() => setEditingItem(null)}
                aria-label="Đóng hộp thoại"
              >
                ✕
              </button>
            </div>

            {submitError && (
              <div className="notice notice-error" role="alert">
                <strong>
                  <span aria-hidden="true">(!) </span>
                  {submitError}
                </strong>
              </div>
            )}

            <div className="pricing-editor-stack">
              <div className="field">
                <label htmlFor="single-price-input">Giá vé mới (VNĐ) *</label>
                <input
                  id="single-price-input"
                  className="pricing-price-input-lg"
                  type="text"
                  inputMode="numeric"
                  value={formatDigitsWithDots(priceInput)}
                  aria-invalid={Boolean(fieldErrors.price)}
                  placeholder="Ví dụ: 95.000"
                  onChange={(e) => {
                    const digits = stripNonDigits(e.target.value);
                    setPriceInput(digits);
                    if (fieldErrors.price) {
                      setFieldErrors((prev) => ({ ...prev, price: undefined }));
                    }
                  }}
                />
                <div className="pricing-quick-deltas" role="group" aria-label="Điều chỉnh nhanh">
                  {QUICK_DELTAS.map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      className="pricing-delta-chip"
                      onClick={() => applyQuickDelta(delta)}
                    >
                      {delta > 0 ? `+${delta / 1000}k` : `${delta / 1000}k`}
                    </button>
                  ))}
                </div>
                {pricePreview && !fieldErrors.price && (
                  <p className="pricing-preview-text">Hiển thị cho khách: {pricePreview}</p>
                )}
                {fieldErrors.price && (
                  <p className="field-error" role="alert">
                    <span aria-hidden="true">(!) </span>
                    {fieldErrors.price}
                  </p>
                )}
              </div>

              <div className="field">
                <label htmlFor="single-desc-input">Mô tả loại vé (tùy chọn)</label>
                <input
                  id="single-desc-input"
                  type="text"
                  maxLength={500}
                  value={descriptionInput}
                  aria-invalid={Boolean(fieldErrors.description)}
                  placeholder="Mô tả ngắn hiển thị cho quản trị viên…"
                  onChange={(e) => {
                    setDescriptionInput(e.target.value);
                    if (fieldErrors.description) {
                      setFieldErrors((prev) => ({ ...prev, description: undefined }));
                    }
                  }}
                />
                {fieldErrors.description && (
                  <p className="field-error" role="alert">
                    <span aria-hidden="true">(!) </span>
                    {fieldErrors.description}
                  </p>
                )}
              </div>
            </div>

            <fieldset className="pricing-effective-fieldset">
              <legend>Thời điểm áp dụng giá mới</legend>
              <div className="pricing-radio-row">
                <label className="pricing-radio-option">
                  <input
                    type="radio"
                    name="single-effective-mode"
                    checked={effectiveMode === 'IMMEDIATE'}
                    onChange={() => {
                      setEffectiveMode('IMMEDIATE');
                      setFieldErrors((prev) => ({ ...prev, effectiveFrom: undefined }));
                    }}
                  />
                  <span>Áp dụng ngay sau khi lưu</span>
                </label>
                <label className="pricing-radio-option">
                  <input
                    type="radio"
                    name="single-effective-mode"
                    checked={effectiveMode === 'SCHEDULED'}
                    onChange={() => setEffectiveMode('SCHEDULED')}
                  />
                  <span>Lên lịch áp dụng (+07:00)</span>
                </label>
              </div>

              {effectiveMode === 'SCHEDULED' && (
                <div className="field pricing-datetime-field">
                  <label htmlFor="single-effective-datetime">Ngày giờ áp dụng (+07:00)</label>
                  <input
                    id="single-effective-datetime"
                    type="datetime-local"
                    value={effectiveLocal}
                    aria-invalid={Boolean(fieldErrors.effectiveFrom)}
                    onChange={(e) => {
                      setEffectiveLocal(e.target.value);
                      if (fieldErrors.effectiveFrom) {
                        setFieldErrors((prev) => ({ ...prev, effectiveFrom: undefined }));
                      }
                    }}
                  />
                  {fieldErrors.effectiveFrom && (
                    <p className="field-error" role="alert">
                      <span aria-hidden="true">(!) </span>
                      {fieldErrors.effectiveFrom}
                    </p>
                  )}
                </div>
              )}
            </fieldset>

            <div className="pricing-editor-actions">
              <Button type="submit" loading={saving}>
                Lưu giá vé
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEditingItem(null)}
              >
                Hủy
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 2: Batch Editor (3 Seat Types) */}
      {batchOpen && (
        <div
          className="pricing-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="batch-price-heading"
          onClick={() => !savingBatch && setBatchOpen(false)}
        >
          <form
            className="pricing-modal-card is-wide"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSaveBatch(e)}
            noValidate
          >
            <div className="pricing-editor-header">
              <div>
                <h2 id="batch-price-heading" className="pricing-section-title">
                  Cập nhật đồng loạt bảng giá vé (3 loại ghế)
                </h2>
                <p className="pricing-hint-text">
                  Lưu nguyên tử trong cùng 1 giao dịch — nếu 1 mục lỗi, toàn bộ sẽ không thay đổi.
                </p>
              </div>
              <button
                type="button"
                className="pricing-modal-close"
                disabled={savingBatch}
                onClick={() => setBatchOpen(false)}
                aria-label="Đóng hộp thoại"
              >
                ✕
              </button>
            </div>

            {batchSubmitError && (
              <div className="notice notice-error" role="alert">
                <strong>
                  <span aria-hidden="true">(!) </span>
                  {batchSubmitError}
                </strong>
              </div>
            )}

            <div className="pricing-batch-rows">
              {batchDrafts.map((row) => {
                const rowErr = batchRowErrors[row.seatType];
                const rowPreview = tryFormatPreviewVnd(row.priceInput);
                return (
                  <div key={row.seatType} className="pricing-batch-row">
                    <div className="field">
                      <label htmlFor={`batch-price-${row.seatType}`}>
                        Giá {TICKET_TYPE_LABELS[row.seatType]} (VNĐ) *
                      </label>
                      <input
                        id={`batch-price-${row.seatType}`}
                        type="text"
                        inputMode="numeric"
                        value={formatDigitsWithDots(row.priceInput)}
                        aria-invalid={Boolean(rowErr?.price)}
                        placeholder="Ví dụ: 95.000"
                        onChange={(e) => {
                          const val = stripNonDigits(e.target.value);
                          setBatchDrafts((prev) =>
                            prev.map((d) =>
                              d.seatType === row.seatType ? { ...d, priceInput: val } : d,
                            ),
                          );
                        }}
                      />
                      {rowPreview && !rowErr?.price && (
                        <p className="pricing-preview-text">{rowPreview}</p>
                      )}
                      {rowErr?.price && (
                        <p className="field-error" role="alert">
                          <span aria-hidden="true">(!) </span>
                          {rowErr.price}
                        </p>
                      )}
                    </div>

                    <div className="field">
                      <label htmlFor={`batch-desc-${row.seatType}`}>Mô tả (tùy chọn)</label>
                      <input
                        id={`batch-desc-${row.seatType}`}
                        type="text"
                        maxLength={500}
                        value={row.descriptionInput}
                        aria-invalid={Boolean(rowErr?.description)}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBatchDrafts((prev) =>
                            prev.map((d) =>
                              d.seatType === row.seatType ? { ...d, descriptionInput: val } : d,
                            ),
                          );
                        }}
                      />
                      {rowErr?.description && (
                        <p className="field-error" role="alert">
                          <span aria-hidden="true">(!) </span>
                          {rowErr.description}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <fieldset className="pricing-effective-fieldset">
              <legend>Thời điểm áp dụng chung</legend>
              <div className="pricing-radio-row">
                <label className="pricing-radio-option">
                  <input
                    type="radio"
                    name="batch-effective-mode"
                    checked={batchEffectiveMode === 'IMMEDIATE'}
                    onChange={() => {
                      setBatchEffectiveMode('IMMEDIATE');
                      setBatchDateError('');
                    }}
                  />
                  <span>Áp dụng ngay sau khi lưu</span>
                </label>
                <label className="pricing-radio-option">
                  <input
                    type="radio"
                    name="batch-effective-mode"
                    checked={batchEffectiveMode === 'SCHEDULED'}
                    onChange={() => setBatchEffectiveMode('SCHEDULED')}
                  />
                  <span>Lên lịch áp dụng (+07:00)</span>
                </label>
              </div>

              {batchEffectiveMode === 'SCHEDULED' && (
                <div className="field pricing-datetime-field">
                  <label htmlFor="batch-effective-datetime">Ngày giờ áp dụng (+07:00)</label>
                  <input
                    id="batch-effective-datetime"
                    type="datetime-local"
                    value={batchEffectiveLocal}
                    aria-invalid={Boolean(batchDateError)}
                    onChange={(e) => {
                      setBatchEffectiveLocal(e.target.value);
                      setBatchDateError('');
                    }}
                  />
                  {batchDateError && (
                    <p className="field-error" role="alert">
                      <span aria-hidden="true">(!) </span>
                      {batchDateError}
                    </p>
                  )}
                </div>
              )}
            </fieldset>

            <div className="pricing-editor-actions">
              <Button type="submit" loading={savingBatch}>
                Lưu bảng giá
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={savingBatch}
                onClick={() => setBatchOpen(false)}
              >
                Hủy
              </Button>
            </div>
          </form>
        </div>
      )}

      {toast && (
        <Toast
          key={toast.id}
          message={toast.message}
          variant={toast.variant}
          onDismiss={dismissToast}
        />
      )}
    </section>
  );
}
