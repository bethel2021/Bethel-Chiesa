import { useEffect, useMemo, useState } from 'react';
import { Loader2, Share2, X } from 'lucide-react';
import type { AnnouncementItem } from '../data/churchData';
import {
  buildAnnouncementShareText,
  buildAnnouncementShareUrl,
  canUseWebShare,
  generateAnnouncementPosterDataUrl,
  isWeChatBrowser,
} from '../utils/announcementShare';
import { ModalDialog } from './ModalDialog';

interface AnnouncementShareModalProps {
  announcement: AnnouncementItem;
  churchName: string;
  onClose: () => void;
}

export function AnnouncementShareModal({
  announcement,
  churchName,
  onClose,
}: AnnouncementShareModalProps) {
  const shareUrl = useMemo(
    () => buildAnnouncementShareUrl(announcement.id),
    [announcement.id]
  );
  const shareText = useMemo(
    () => buildAnnouncementShareText(announcement, churchName, shareUrl),
    [announcement, churchName, shareUrl]
  );
  const inWeChat = useMemo(() => isWeChatBrowser(), []);
  const supportsSystemShare = useMemo(() => canUseWebShare(), []);

  const [posterUrl, setPosterUrl] = useState<string>('');
  const [posterLoading, setPosterLoading] = useState<boolean>(true);
  const [posterError, setPosterError] = useState<string>('');
  const [shareHint, setShareHint] = useState<string>('');

  useEffect(() => {
    let active = true;
    setPosterLoading(true);
    setPosterError('');
    setPosterUrl('');

    generateAnnouncementPosterDataUrl(announcement, churchName, shareUrl)
      .then((dataUrl) => {
        if (!active) return;
        setPosterUrl(dataUrl);
      })
      .catch(() => {
        if (!active) return;
        setPosterError(
          inWeChat
            ? '海报暂未能生成，请点击右上角「···」分享。'
            : '海报暂未能生成，请直接点击下方按钮分享。'
        );
      })
      .finally(() => {
        if (!active) return;
        setPosterLoading(false);
      });

    return () => {
      active = false;
    };
  }, [announcement, churchName, inWeChat, shareUrl]);

  const handleShareToMoments = async () => {
    setShareHint('');
    if (supportsSystemShare) {
      try {
        await navigator.share({
          title: announcement.title,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    setShareHint(
      inWeChat
        ? '请点击页面右上角「···」→「分享到朋友圈」，或长按上方海报图片保存后发到朋友圈。'
        : '当前浏览器暂不支持直接唤起系统分享，请长按或右键保存上方海报图片后打开微信发到朋友圈。'
    );
  };

  return (
    <ModalDialog
      labelledBy="share-announcement-title"
      maxWidthClass="max-w-lg"
      overlayClassName="bg-[#141210]/65 backdrop-blur-[2px]"
      containerClassName="bg-[var(--theme-bg)] border border-[var(--theme-border)] rounded-lg max-h-[90vh] overflow-y-auto p-5 md:p-6 shadow-xl"
      onClose={onClose}
    >
      <div className="flex items-start justify-between gap-4 pb-3.5 border-b border-[var(--theme-border)]">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[var(--theme-accent)] mb-1">
            分享转发公告
          </p>
          <h3
            id="share-announcement-title"
            className="font-editorial text-lg md:text-xl font-semibold text-[var(--theme-ink)] leading-snug line-clamp-2"
          >
            {announcement.title}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭分享窗口"
          className="w-9 h-9 inline-flex items-center justify-center rounded-md text-[var(--theme-ink-muted)] hover:text-[var(--theme-ink)] hover:bg-[var(--theme-surface-alt)] transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {inWeChat && (
        <div className="mt-4 px-3.5 py-2.5 rounded-md border border-[var(--theme-border-strong)] bg-[var(--theme-surface)] text-xs text-[var(--theme-ink-body)] leading-relaxed">
          您正在微信中浏览：可点击页面<strong>右上角「···」→「分享到朋友圈」</strong>，或<strong>长按下方海报保存图片</strong>后发到朋友圈。
        </div>
      )}

      {/* Share Poster Preview */}
      <div className="mt-4">
        <div className="rounded-lg border border-[var(--theme-border)] bg-[var(--theme-surface)]/60 overflow-hidden flex items-center justify-center min-h-[220px] p-3">
          {posterLoading ? (
            <div className="flex flex-col items-center gap-2 py-8 text-xs text-[var(--theme-ink-muted)]">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--theme-accent)]" />
              <span>正在生成带二维码的分享海报…</span>
            </div>
          ) : posterUrl ? (
            <img
              src={posterUrl}
              alt={`${announcement.title} 分享海报`}
              className="w-full max-w-[320px] max-h-[380px] object-contain rounded shadow-sm select-auto"
            />
          ) : (
            <p className="text-xs text-[var(--theme-ink-muted)] text-center px-4 py-6">
              {posterError || '暂无法生成海报'}
            </p>
          )}
        </div>
        {posterUrl && (
          <p className="mt-2 text-center text-xs text-[var(--theme-ink-subtle)]">
            手机端长按海报图片即可保存相册或发送给朋友
          </p>
        )}
      </div>

      {/* Action Button (hidden in WeChat in-app browser) */}
      {!inWeChat && (
        <>
          <div className="mt-4">
            <button
              type="button"
              onClick={() => void handleShareToMoments()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[var(--theme-accent)] hover:bg-[var(--theme-accent-hover)] rounded-md transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>分享到微信朋友圈</span>
            </button>
          </div>

          {shareHint && (
            <p
              role="status"
              className="mt-3 px-3 py-2 rounded-md border border-[var(--theme-border-strong)] bg-[var(--theme-surface)] text-center text-xs text-[var(--theme-ink-body)] leading-relaxed"
            >
              {shareHint}
            </p>
          )}
        </>
      )}
    </ModalDialog>
  );
}
