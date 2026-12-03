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

type HistoryFilter = 'ALL' | SeatTypeCode;
type EffectiveMode = 'IMMEDIATE' | 'SCHEDULED';

interface BatchRowDraft {
  seatType: SeatTypeCode;
  priceInput: string;
  descriptionInput: string;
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

export function TicketPricingPanel({ onSessionExpired }: Props) {
  const [overview, setOverview] = useState<PricingOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState('');

  const [historyItems, setHistoryItems] = useState<PriceHistoryEntry[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('ALL');
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState('');

  // Single-card editor state (UC18 Basic Flow steps 3-6)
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

  // Batch editor state (PUT /api/v1/admin/pricing)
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

  function openSingleEditor(item: TicketPriceItem) {
    setBatchOpen(false);
    setEditingItem(item);
    setPriceInput(item.price ?? '');
    setDescriptionInput(item.description ?? '');
    setEffectiveMode('IMMEDIATE');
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

  return (
    <section className="pricing-panel" aria-labelledby="pricing-mgmt-heading">
      <div className="pricing-header">
        <div>
          <h1 id="pricing-mgmt-heading" className="pricing-page-title">
            Quản lý Loại vé & Giá vé
          </h1>
          <p className="pricing-page-subtitle">
            Cấu hình giá vé theo từng loại ghế (Ghế Thường, Ghế VIP, Ghế Đôi). Khách hàng tự động
            nhận giá vé tương ứng khi chọn ghế.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={loadingOverview || !overview || saving}
          onClick={openBatchEditor}
        >
          Cập nhật cả 3 loại vé
        </Button>
      </div>

      <div className="notice notice-info pricing-snapshot-notice" role="note">
        <strong>
          <span aria-hidden="true">i </span>Nguyên tắc bảo toàn giá vé (UC18):
        </strong>
        <p>
          Mức giá mới chỉ áp dụng cho các lượt chọn ghế mới sau thời điểm có hiệu lực. Ghế đang được
          giữ chỗ (10 phút) và vé đã bán trước đó luôn giữ nguyên giá tại thời điểm giữ/mua.
        </p>
      </div>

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
          <>
            <ul className="pricing-cards-grid" aria-label="Bảng giá vé theo loại ghế">
              {overview.ticketTypes.map((item) => {
                const isEditing = editingItem?.seatType === item.seatType;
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
                  <li
                    key={item.seatTypeId}
                    className={`pricing-card pricing-type-card ${isEditing ? 'is-selected' : ''}`}
                  >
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

                    <dl className="pricing-meta-list">
                      <div>
                        <dt>Hiệu lực từ:</dt>
                        <dd>
                          {item.effectiveFrom ? formatVietnamDateTime(item.effectiveFrom) : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt>Cập nhật gần nhất:</dt>
                        <dd>
                          {item.updatedAt ? formatVietnamDateTime(item.updatedAt) : '—'}
                          {item.updatedByName ? ` · ${item.updatedByName}` : ''}
                        </dd>
                      </div>
                    </dl>

                    {upcomingForType.length > 0 && (
                      <div className="pricing-upcoming-chip">
                        <span aria-hidden="true">◷ </span>
                        Sắp áp dụng: <strong>{formatVnd(upcomingForType[0]!.price)}</strong> từ{' '}
                        {formatVietnamDateTime(upcomingForType[0]!.effectiveFrom)}
                      </div>
                    )}

                    <div className="pricing-card-actions">
                      <Button
                        type="button"
                        variant={isEditing ? 'outline' : 'primary'}
                        onClick={() => openSingleEditor(item)}
                      >
                        {isEditing ? 'Đang chỉnh sửa…' : 'Chỉnh sửa giá'}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {editingItem && (
              <form
                className="pricing-card pricing-editor-card"
                onSubmit={(e) => void handleSaveSingle(e)}
                noValidate
                aria-labelledby="edit-price-heading"
              >
                <div className="pricing-editor-header">
                  <div>
                    <h2 id="edit-price-heading" className="pricing-section-title">
                      Chỉnh sửa giá vé: {TICKET_TYPE_LABELS[editingItem.seatType]} (
                      {editingItem.seatType})
                    </h2>
                    <p className="pricing-hint-text">
                      Giá hiện hành:{' '}
                      <strong>
                        {editingItem.price !== null
                          ? formatVnd(editingItem.price)
                          : 'Chưa cấu hình'}
                      </strong>
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saving}
                    onClick={() => setEditingItem(null)}
                  >
                    Đóng
                  </Button>
                </div>

                {submitError && (
                  <div className="notice notice-error" role="alert">
                    <strong>
                      <span aria-hidden="true">(!) </span>
                      {submitError}
                    </strong>
                  </div>
                )}

                <div className="pricing-editor-grid">
                  <div className="field">
                    <label htmlFor="single-price-input">Giá vé mới (VNĐ) *</label>
                    <input
                      id="single-price-input"
                      type="text"
                      inputMode="numeric"
                      value={priceInput}
                      aria-invalid={Boolean(fieldErrors.price)}
                      placeholder="Ví dụ: 95000"
                      onChange={(e) => {
                        setPriceInput(e.target.value);
                        if (fieldErrors.price) {
                          setFieldErrors((prev) => ({ ...prev, price: undefined }));
                        }
                      }}
                    />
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
                    <textarea
                      id="single-desc-input"
                      className="pricing-textarea"
                      rows={2}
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
                      <span>Lên lịch áp dụng từ (giờ Việt Nam +07:00)</span>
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
            )}

            {batchOpen && (
              <form
                className="pricing-card pricing-editor-card"
                onSubmit={(e) => void handleSaveBatch(e)}
                noValidate
                aria-labelledby="batch-price-heading"
              >
                <div className="pricing-editor-header">
                  <div>
                    <h2 id="batch-price-heading" className="pricing-section-title">
                      Cập nhật đồng loạt bảng giá vé (3 loại ghế)
                    </h2>
                    <p className="pricing-hint-text">
                      Tất cả thay đổi được ghi nhận trong cùng một giao dịch nguyên tử (nếu có 1 mục
                      lỗi, toàn bộ sẽ không thay đổi).
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={savingBatch}
                    onClick={() => setBatchOpen(false)}
                  >
                    Đóng
                  </Button>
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
                            value={row.priceInput}
                            aria-invalid={Boolean(rowErr?.price)}
                            onChange={(e) => {
                              const val = e.target.value;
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
                      <span>Lên lịch áp dụng từ (giờ Việt Nam +07:00)</span>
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
            )}

            {overview.upcomingPrices.length > 0 && (
              <div className="pricing-card">
                <h2 className="pricing-section-title">
                  Giá vé đã lên lịch áp dụng ({overview.upcomingPrices.length})
                </h2>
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
              </div>
            )}
          </>
        )
      )}

      <div className="pricing-card pricing-history-card">
        <div className="pricing-history-header">
          <div>
            <h2 className="pricing-section-title">Lịch sử thay đổi giá vé</h2>
            <p className="pricing-hint-text">
              Mọi thay đổi giá vé đều được lưu vết cùng tên Quản trị viên và thời gian (UC18).
            </p>
          </div>
          <div className="pricing-filter-chips" role="group" aria-label="Lọc lịch sử theo loại vé">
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
                        <td className="pricing-td-num">{formatVietnamDateTime(entry.createdAt)}</td>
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
                Trang {historyPage} / {totalPages} · Tổng {historyTotal} bản ghi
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
