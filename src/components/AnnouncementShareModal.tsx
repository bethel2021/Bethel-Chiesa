import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Link2, Loader2, Share2, X } from 'lucide-react';
import type { AnnouncementItem } from '../data/churchData';
import {
  buildAnnouncementShareText,
  buildAnnouncementShareUrl,
  canUseWebShare,
  copyTextToClipboard,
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
  const [copiedMode, setCopiedMode] = useState<'text' | 'link' | null>(null);
  const [copyError, setCopyError] = useState<string>('');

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
        setPosterError('海报暂未能生成，请直接复制下方链接或文案分享。');
      })
      .finally(() => {
        if (!active) return;
        setPosterLoading(false);
      });

    return () => {
      active = false;
    };
  }, [announcement, churchName, shareUrl]);

  useEffect(() => {
    if (!copiedMode) return;
    const timer = window.setTimeout(() => setCopiedMode(null), 2600);
    return () => window.clearTimeout(timer);
  }, [copiedMode]);

  const handleCopyText = async () => {
    setCopyError('');
    const ok = await copyTextToClipboard(shareText);
    if (ok) {
      setCopiedMode('text');
    } else {
      setCopyError('复制失败，请手动长按选中下方链接进行复制。');
    }
  };

  const handleCopyLink = async () => {
    setCopyError('');
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedMode('link');
    } else {
      setCopyError('复制失败，请手动长按选中下方链接进行复制。');
    }
  };

  const handleSystemShare = async () => {
    try {
      await navigator.share({
        title: announcement.title,
        text: shareText,
        url: shareUrl,
      });
    } catch {
      // User dismissed share sheet or unsupported payload
    }
  };

  const downloadFilename = `伯特利教会公告-${announcement.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'share'}.png`;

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
            手机 / 微信中长按海报图片即可保存相册或发送给朋友、发朋友圈
          </p>
        )}
      </div>

      {/* Direct Link Readout */}
      <div className="mt-4 px-3 py-2 rounded-md border border-[var(--theme-border)] bg-[var(--theme-card)] text-xs text-[var(--theme-ink-muted)] font-mono break-all select-all">
        {shareUrl}
      </div>

      {copyError && (
        <p role="alert" className="mt-2 text-xs text-[var(--theme-alert)]">
          {copyError}
        </p>
      )}

      {/* Action Buttons */}
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => void handleCopyText()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[var(--theme-accent)] hover:bg-[var(--theme-accent-hover)] rounded-md transition-colors cursor-pointer"
        >
          {copiedMode === 'text' ? (
            <>
              <Check className="w-4 h-4" />
              <span>已复制文案与链接</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4" />
              <span>复制分享文案与链接</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => void handleCopyLink()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--theme-ink)] bg-[var(--theme-card)] border border-[var(--theme-border-strong)] hover:bg-[var(--theme-surface)] rounded-md transition-colors cursor-pointer"
        >
          {copiedMode === 'link' ? (
            <>
              <Check className="w-4 h-4 text-[var(--theme-accent)]" />
              <span>已复制公告链接</span>
            </>
          ) : (
            <>
              <Link2 className="w-4 h-4" />
              <span>仅复制公告链接</span>
            </>
          )}
        </button>

        {posterUrl && (
          <a
            href={posterUrl}
            download={downloadFilename}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--theme-ink)] bg-[var(--theme-surface)] border border-[var(--theme-border)] hover:bg-[var(--theme-surface-alt)] rounded-md transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>保存海报发朋友圈</span>
          </a>
        )}

        {supportsSystemShare && (
          <button
            type="button"
            onClick={() => void handleSystemShare()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--theme-accent)] bg-[var(--theme-card)] border border-[var(--theme-accent)]/35 hover:bg-[var(--theme-surface)] rounded-md transition-colors cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>调用系统分享</span>
          </button>
        )}
      </div>

      {!inWeChat && (
        <p className="mt-3 text-center text-[11px] text-[var(--theme-ink-subtle)] leading-relaxed">
          提示：保存海报或复制文案后，打开微信即可快速发到朋友圈或微信群，他人打开链接将直达此条公告。
        </p>
      )}
    </ModalDialog>
  );
}
