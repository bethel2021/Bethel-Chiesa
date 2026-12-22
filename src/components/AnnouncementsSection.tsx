import { useMemo, useState, type KeyboardEvent } from 'react';
import { ArrowUpRight, CalendarClock, MapPin, UserCheck, X } from 'lucide-react';
import { usePublicChurchData } from '../context/ChurchDataContext';
import type { AnnouncementItem } from '../data/churchData';
import { ModalDialog } from './ModalDialog';
import { SafeImage } from './SafeImage';

type CategoryFilter = '全部' | AnnouncementItem['category'];

const CATEGORIES: CategoryFilter[] = [
  '全部',
  '特别聚会',
  '家事注意',
];

interface AnnouncementsSectionProps {
  selectedAnnouncementId?: string | null;
  onSelectAnnouncement?: (item: AnnouncementItem | null) => void;
}

export function AnnouncementsSection({
  selectedAnnouncementId,
  onSelectAnnouncement,
}: AnnouncementsSectionProps = {}) {
  const { announcements, cloudLoading } = usePublicChurchData();
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('全部');
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);

  const isControlled = typeof onSelectAnnouncement === 'function';
  const effectiveSelectedId = isControlled ? selectedAnnouncementId : localSelectedId;

  const activeAnnouncement = useMemo(
    () =>
      effectiveSelectedId
        ? announcements.find((item) => item.id === effectiveSelectedId) ?? null
        : null,
    [announcements, effectiveSelectedId]
  );

  const openAnnouncement = (item: AnnouncementItem) => {
    if (isControlled) {
      onSelectAnnouncement(item);
    } else {
      setLocalSelectedId(item.id);
    }
  };

  const closeAnnouncement = () => {
    if (isControlled) {
      onSelectAnnouncement(null);
    } else {
      setLocalSelectedId(null);
    }
  };

  const handleCardKeyDown = (e: KeyboardEvent<HTMLElement>, item: AnnouncementItem) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openAnnouncement(item);
    }
  };

  const visibleAnnouncements = useMemo(
    () =>
      selectedCategory === '全部'
        ? announcements
        : announcements.filter((item) => item.category === selectedCategory),
    [announcements, selectedCategory]
  );

  const orderedAnnouncements = useMemo(() => {
    if (selectedCategory !== '全部') return visibleAnnouncements;
    const featured = visibleAnnouncements.filter((item) => item.isFeatured);
    const others = visibleAnnouncements.filter((item) => !item.isFeatured);
    return [...featured, ...others];
  }, [selectedCategory, visibleAnnouncements]);

  const hasAnyImage = useMemo(
    () => orderedAnnouncements.some((item) => Boolean(item.image && item.image.trim())),
    [orderedAnnouncements]
  );

  const modalDescriptionParagraphs = useMemo(() => {
    if (!activeAnnouncement) return [];
    const summaryText = activeAnnouncement.summary.trim();
    const detailParagraphs = activeAnnouncement.details
      .map((p) => p.trim())
      .filter((p) => p.length > 0 && p !== summaryText);
    return summaryText ? [summaryText, ...detailParagraphs] : detailParagraphs;
  }, [activeAnnouncement]);

  if (cloudLoading && announcements.length === 0) {
    return (
      <section id="announcements" className="py-12 md:py-14 border-b border-[var(--theme-border)]">
        <div className="max-w-[1200px] mx-auto px-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-7">
            <div className="max-w-2xl">
              <div className="w-32 h-3 bg-[var(--theme-ink)]/10 rounded animate-pulse mb-2" />
              <div className="w-48 h-9 bg-[var(--theme-ink)]/15 rounded animate-pulse" />
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="w-20 h-8 bg-[var(--theme-ink)]/10 rounded-md animate-pulse" />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 lg:gap-6">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-xl overflow-hidden animate-pulse flex flex-col"
              >
                <div className="aspect-[16/10] w-full bg-[var(--theme-ink)]/10" />
                <div className="p-4 md:p-5 flex-1 flex flex-col">
                  <div className="w-20 h-3 bg-[var(--theme-ink)]/15 rounded mb-2" />
                  <div className="w-4/5 h-5 bg-[var(--theme-ink)]/20 rounded mb-2" />
                  <div className="w-full h-3.5 bg-[var(--theme-ink)]/15 rounded mb-1.5" />
                  <div className="w-2/3 h-3.5 bg-[var(--theme-ink)]/15 rounded mb-4" />
                  <div className="mt-auto pt-3 border-t border-[var(--theme-surface-alt)] flex items-center justify-between">
                    <div className="w-28 h-3 bg-[var(--theme-ink)]/10 rounded" />
                    <div className="w-16 h-3 bg-[var(--theme-ink)]/15 rounded" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section id="announcements" className="py-12 md:py-14 border-b border-[var(--theme-border)]">
      <div className="max-w-[1200px] mx-auto px-6">
        {/* Section Header + Category Filter */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-7">
          <div className="max-w-2xl">
            <p className="text-xs tracking-widest text-[var(--theme-ink-subtle)] mb-2">
              06. 近期动态与家事报道
            </p>
            <h2 className="font-editorial text-3xl md:text-4xl font-semibold text-[var(--theme-ink)] tracking-tight">
              最新家事公告
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)] ${
                  selectedCategory === category
                    ? 'bg-[var(--theme-accent)] text-white'
                    : 'bg-[var(--theme-surface)] text-[var(--theme-ink-muted)] hover:text-[var(--theme-ink)]'
                }`}
              >
                {category}
              </button>
            ))}
          </div>
        </div>

        {/* Uniform Compact Announcements Grid (3 per row on desktop) */}
        {orderedAnnouncements.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 lg:gap-6">
            {orderedAnnouncements.map((item) => (
              <article
                key={item.id}
                role="button"
                tabIndex={0}
                aria-label={`查看公告详情：${item.title}`}
                onClick={() => openAnnouncement(item)}
                onKeyDown={(e) => handleCardKeyDown(e, item)}
                className={`group rounded-xl overflow-hidden border transition-all duration-200 flex flex-col cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--theme-accent)] ${
                  item.isFeatured
                    ? 'bg-[var(--theme-surface)]/80 hover:bg-[var(--theme-surface)] border-[var(--theme-border)] hover:border-[var(--theme-accent)]/45'
                    : 'bg-[var(--theme-bg)] hover:bg-[var(--theme-surface)]/45 border-[var(--theme-border)] hover:border-[var(--theme-accent)]/45'
                }`}
              >
                {hasAnyImage && (
                  <div className="aspect-[16/10] w-full overflow-hidden border-b border-[var(--theme-border)]/70 bg-[var(--theme-surface-alt)] shrink-0">
                    <SafeImage
                      src={item.image || ''}
                      alt={item.title}
                      fallbackLabel={item.title}
                      fitMode="auto-contain-portrait"
                      className="w-full h-full group-hover:scale-[1.02] transition-transform duration-300"
                    />
                  </div>
                )}

                <div className="p-4 md:p-5 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--theme-ink-subtle)] mb-1">
                      {item.isFeatured && (
                        <>
                          <span className="font-medium text-[var(--theme-gold)]">重点公告</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="text-[var(--theme-accent)] font-medium">{item.category}</span>
                    </div>

                    <h3 className="font-editorial text-lg font-semibold text-[var(--theme-ink)] group-hover:text-[var(--theme-accent)] transition-colors leading-snug line-clamp-2">
                      {item.title}
                    </h3>

                    <p className="mt-1.5 text-xs md:text-sm text-[var(--theme-ink-muted)] leading-relaxed line-clamp-2">
                      {item.summary}
                    </p>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-[var(--theme-surface-alt)] flex items-center justify-between gap-3">
                    <span className="text-xs text-[var(--theme-ink-subtle)] truncate tabular-nums">
                      {[item.time, item.location].filter(Boolean).join(' · ')}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openAnnouncement(item);
                      }}
                      className="inline-flex items-center gap-1 min-h-[32px] text-xs font-medium text-[var(--theme-accent)] group-hover:underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>查看详情</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Announcement Detail Modal */}
      {activeAnnouncement && (
        <ModalDialog
          labelledBy="announcement-modal-title"
          maxWidthClass="max-w-2xl"
          overlayClassName="bg-[#141210]/60 backdrop-blur-[2px]"
          containerClassName="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-lg max-h-[88vh] overflow-y-auto p-6 md:p-8 shadow-xl"
          onClose={closeAnnouncement}
        >
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--theme-border)]">
            <div>
              <p className="text-xs text-[var(--theme-ink-subtle)] mb-1.5 flex flex-wrap items-center gap-2">
                {activeAnnouncement.isFeatured && (
                  <>
                    <span className="font-medium text-[var(--theme-gold)]">重点公告</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="font-medium text-[var(--theme-accent)]">
                  {activeAnnouncement.category}
                </span>
              </p>
              <h3
                id="announcement-modal-title"
                className="font-editorial text-2xl md:text-[1.75rem] font-semibold text-[var(--theme-ink)] leading-snug"
              >
                {activeAnnouncement.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={closeAnnouncement}
              aria-label="关闭公告详情"
              className="w-9 h-9 inline-flex items-center justify-center rounded-md text-[var(--theme-ink-muted)] hover:text-[var(--theme-ink)] hover:bg-[var(--theme-surface-alt)] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Activity Photo */}
          <div className="mt-5 aspect-[16/9] w-full overflow-hidden rounded-md border border-[var(--theme-border)] bg-[var(--theme-surface)]/45">
            <SafeImage
              src={activeAnnouncement.image || ''}
              alt={activeAnnouncement.title}
              fallbackLabel={activeAnnouncement.title}
              priority
              fitMode="auto-contain-portrait"
              className="w-full h-full"
            />
          </div>

          {/* Detailed Time & Venue Schedule */}
          {(() => {
            const visibleCount = [
              activeAnnouncement.time,
              activeAnnouncement.location,
              activeAnnouncement.contact,
            ].filter((val) => Boolean(val && val.trim())).length;

            if (visibleCount === 0) return null;

            const gridColsClass =
              visibleCount === 1
                ? 'sm:grid-cols-1'
                : visibleCount === 2
                  ? 'sm:grid-cols-2'
                  : 'sm:grid-cols-3';

            return (
              <dl
                className={`mt-5 bg-[var(--theme-surface)]/70 border border-[var(--theme-border)] rounded-md p-4 grid grid-cols-1 ${gridColsClass} gap-x-6 gap-y-3.5 text-xs`}
              >
                {activeAnnouncement.time && (
                  <div className="flex items-start gap-2.5">
                    <CalendarClock
                      aria-hidden="true"
                      className="w-4 h-4 text-[var(--theme-gold)] shrink-0 mt-0.5"
                    />
                    <div>
                      <dt className="text-[var(--theme-ink-subtle)] mb-0.5">具体时间安排</dt>
                      <dd className="text-[var(--theme-ink)] font-medium tabular-nums">
                        {activeAnnouncement.time}
                      </dd>
                    </div>
                  </div>
                )}

                {activeAnnouncement.location && (
                  <div className="flex items-start gap-2.5">
                    <MapPin
                      aria-hidden="true"
                      className="w-4 h-4 text-[var(--theme-accent)] shrink-0 mt-0.5"
                    />
                    <div>
                      <dt className="text-[var(--theme-ink-subtle)] mb-0.5">聚会地点</dt>
                      <dd className="text-[var(--theme-ink)] font-medium">
                        {activeAnnouncement.location}
                      </dd>
                    </div>
                  </div>
                )}

                {activeAnnouncement.contact && (
                  <div className="flex items-start gap-2.5">
                    <UserCheck
                      aria-hidden="true"
                      className="w-4 h-4 text-[var(--theme-accent)] shrink-0 mt-0.5"
                    />
                    <div>
                      <dt className="text-[var(--theme-ink-subtle)] mb-0.5">负责联系人</dt>
                      <dd className="text-[var(--theme-ink)] font-medium">
                        {activeAnnouncement.contact}
                      </dd>
                    </div>
                  </div>
                )}
              </dl>
            );
          })()}

          {/* Full Description */}
          <div className="py-5 space-y-3 text-[15px] text-[var(--theme-ink-body)] leading-relaxed">
            {modalDescriptionParagraphs.map((paragraph, idx) => (
              <p key={idx} className={idx === 0 ? 'font-medium text-[var(--theme-ink)]' : undefined}>
                {paragraph}
              </p>
            ))}
          </div>

          <div className="pt-4 border-t border-[var(--theme-border)] flex items-center justify-end">
            <button
              type="button"
              onClick={closeAnnouncement}
              className="px-4 py-2 text-xs font-medium text-white bg-[var(--theme-accent)] hover:bg-[var(--theme-accent-hover)] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              我知道了
            </button>
          </div>
        </ModalDialog>
      )}
    </section>
  );
}
