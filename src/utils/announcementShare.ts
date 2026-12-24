import QRCode from 'qrcode';
import type { AnnouncementItem } from '../data/churchData';
import { filterSafeImageSrc } from './urlSafety';

export function isWeChatBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /MicroMessenger/i.test(navigator.userAgent);
}

export function canUseWebShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export function buildAnnouncementShareUrl(announcementId: string): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://betelitalia.org';
  const url = new URL('/', origin);
  if (announcementId.trim()) {
    url.searchParams.set('announcement', announcementId.trim());
  }
  url.hash = 'announcements';
  return url.toString();
}

export function buildAnnouncementShareText(
  item: AnnouncementItem,
  churchName: string,
  shareUrl: string
): string {
  const resolvedChurch = churchName.trim() || '基督教意大利伯特利教会';
  const lines: string[] = [`【${resolvedChurch}】${item.title.trim()}`];

  const meta: string[] = [];
  if (item.time?.trim()) meta.push(`时间：${item.time.trim()}`);
  if (item.location?.trim()) meta.push(`地点：${item.location.trim()}`);
  if (item.contact?.trim()) meta.push(`联系：${item.contact.trim()}`);
  if (meta.length > 0) {
    lines.push(meta.join('\n'));
  }

  if (item.summary?.trim()) {
    lines.push(item.summary.trim());
  }

  lines.push(`查看完整公告：${shareUrl}`);
  return lines.join('\n\n');
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for WebViews / restricted contexts
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

function loadPosterImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const safeSrc = filterSafeImageSrc(src, '');
    if (!safeSrc) {
      resolve(null);
      return;
    }
    const img = new Image();
    const isDataUri = safeSrc.startsWith('data:image/');
    if (!isDataUri) {
      img.crossOrigin = 'anonymous';
    }
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };
    const timer = window.setTimeout(() => finish(null), 6000);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = safeSrc;
  });
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);
  const lines: string[] = [];

  for (const para of paragraphs) {
    let current = '';
    for (const char of Array.from(para)) {
      const candidate = current + char;
      if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = char;
        if (lines.length >= maxLines) {
          const last = lines[maxLines - 1];
          lines[maxLines - 1] =
            last.length > 1 ? `${last.slice(0, last.length - 1)}…` : `${last}…`;
          return lines;
        }
      } else {
        current = candidate;
      }
    }
    if (current) {
      lines.push(current);
      if (lines.length >= maxLines) {
        return lines;
      }
    }
  }

  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export async function generateAnnouncementPosterDataUrl(
  item: AnnouncementItem,
  churchName: string,
  shareUrl: string
): Promise<string> {
  const resolvedChurch = churchName.trim() || '基督教意大利伯特利教会';
  const width = 960;
  const paddingX = 64;
  const cardX = 36;
  const cardY = 36;
  const cardW = width - cardX * 2;
  const contentW = cardW - paddingX * 2;

  const [coverImg, qrDataUrl] = await Promise.all([
    item.image ? loadPosterImage(item.image) : Promise.resolve(null),
    QRCode.toDataURL(shareUrl, {
      width: 240,
      margin: 1,
      color: {
        dark: '#1C1917',
        light: '#FFFFFF',
      },
    }),
  ]);
  const qrImg = await loadPosterImage(qrDataUrl);

  // Measure dynamic vertical layout on a scratch canvas first
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('当前浏览器暂不支持生成海报图片。');
  }

  const isPortrait = Boolean(
    coverImg &&
      coverImg.naturalWidth > 0 &&
      coverImg.naturalHeight > 0 &&
      coverImg.naturalWidth / coverImg.naturalHeight < 0.95
  );
  const headerH = 92;
  const coverH = coverImg ? (isPortrait ? 580 : 420) : 0;
  const bodyTopPad = coverImg ? 48 : 36;

  mCtx.font = '600 44px "Noto Serif SC", "Songti SC", Georgia, serif';
  const titleLines = wrapCanvasText(mCtx, item.title.trim(), contentW, 3);
  const titleH = titleLines.length * 60;

  const metaItems: { label: string; value: string }[] = [];
  if (item.time?.trim()) metaItems.push({ label: '时间', value: item.time.trim() });
  if (item.location?.trim()) metaItems.push({ label: '地点', value: item.location.trim() });
  if (item.contact?.trim()) metaItems.push({ label: '联系', value: item.contact.trim() });

  mCtx.font = '500 26px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const metaWrapped = metaItems.map((m) => ({
    label: m.label,
    lines: wrapCanvasText(mCtx, m.value, contentW - 120, 2),
  }));
  const metaInnerH =
    metaWrapped.length > 0
      ? metaWrapped.reduce((acc, m) => acc + m.lines.length * 38 + 12, -12) + 40
      : 0;

  mCtx.font = '400 28px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const summaryLines = item.summary?.trim()
    ? wrapCanvasText(mCtx, item.summary.trim(), contentW, 5)
    : [];
  const summaryH = summaryLines.length > 0 ? summaryLines.length * 44 : 0;

  const footerH = 224;
  let cursor = headerH + coverH + bodyTopPad;
  if (item.isFeatured) cursor += 42;
  cursor += titleH;
  if (metaInnerH > 0) cursor += 28 + metaInnerH;
  if (summaryH > 0) cursor += 28 + summaryH;
  const cardH = cursor + 44 + footerH;
  const totalHeight = cardY * 2 + cardH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('当前浏览器暂不支持生成海报图片。');
  }

  // Outer warm parchment background
  ctx.fillStyle = '#F1ECE2';
  ctx.fillRect(0, 0, width, totalHeight);

  // Subtle card shadow + main card
  ctx.save();
  ctx.shadowColor = 'rgba(28, 25, 23, 0.08)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20);
  ctx.fillStyle = '#FAF8F4';
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20);
  ctx.clip();

  // Top accent bar
  ctx.fillStyle = '#1E3A5F';
  ctx.fillRect(cardX, cardY, cardW, 10);

  // Header brand bar
  ctx.fillStyle = '#1C1917';
  ctx.font = '600 28px "Noto Serif SC", "Songti SC", Georgia, serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(resolvedChurch, cardX + paddingX, cardY + 54);

  ctx.fillStyle = '#78716C';
  ctx.font = '500 22px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const badgeText = '教会公告';
  const badgeW = ctx.measureText(badgeText).width;
  ctx.fillText(badgeText, cardX + cardW - paddingX - badgeW, cardY + 54);

  let y = cardY + headerH;

  // Hairline under header
  ctx.fillStyle = '#E5DFD3';
  ctx.fillRect(cardX + paddingX, y - 1, contentW, 1);

  // Optional cover image (portrait images are framed cleanly on a solid neutral backdrop without duplication)
  if (coverImg && coverImg.naturalWidth > 0 && coverImg.naturalHeight > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(cardX, y, cardW, coverH);
    ctx.clip();

    ctx.fillStyle = '#EFEAE0';
    ctx.fillRect(cardX, y, cardW, coverH);
    const imgRatio = coverImg.naturalWidth / coverImg.naturalHeight;
    const boxRatio = cardW / coverH;
    if (isPortrait) {
      const innerPadY = 24;
      const innerPadX = 32;
      const maxW = cardW - innerPadX * 2;
      const maxH = coverH - innerPadY * 2;
      const cScale = Math.min(maxW / coverImg.naturalWidth, maxH / coverImg.naturalHeight);
      const cw = coverImg.naturalWidth * cScale;
      const ch = coverImg.naturalHeight * cScale;
      const cx = cardX + (cardW - cw) / 2;
      const cy = y + (coverH - ch) / 2;

      ctx.save();
      ctx.shadowColor = 'rgba(28, 25, 23, 0.12)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(cx, cy, cw, ch);
      ctx.restore();

      ctx.drawImage(coverImg, cx, cy, cw, ch);
      ctx.strokeStyle = '#DFD8C8';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx, cy, cw, ch);
    } else if (imgRatio > boxRatio) {
      const sw = coverImg.naturalHeight * boxRatio;
      const sx = (coverImg.naturalWidth - sw) / 2;
      ctx.drawImage(coverImg, sx, 0, sw, coverImg.naturalHeight, cardX, y, cardW, coverH);
    } else {
      const sh = coverImg.naturalWidth / boxRatio;
      const sy = (coverImg.naturalHeight - sh) / 2;
      ctx.drawImage(coverImg, 0, sy, coverImg.naturalWidth, sh, cardX, y, cardW, coverH);
    }
    ctx.restore();

    y += coverH;
    ctx.fillStyle = '#E5DFD3';
    ctx.fillRect(cardX, y, cardW, 1);
  }

  y += bodyTopPad;
  ctx.textBaseline = 'top';

  if (item.isFeatured) {
    ctx.fillStyle = '#8B5E34';
    ctx.font = '600 22px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('重点公告', cardX + paddingX, y);
    y += 42;
  }

  // Title
  ctx.fillStyle = '#1C1917';
  ctx.font = '600 44px "Noto Serif SC", "Songti SC", Georgia, serif';
  for (const line of titleLines) {
    ctx.fillText(line, cardX + paddingX, y);
    y += 60;
  }

  // Metadata panel
  if (metaWrapped.length > 0) {
    y += 28;
    drawRoundedRect(ctx, cardX + paddingX, y, contentW, metaInnerH, 12);
    ctx.fillStyle = '#F3EFE6';
    ctx.fill();
    ctx.strokeStyle = '#E5DFD3';
    ctx.lineWidth = 1;
    ctx.stroke();

    let my = y + 20;
    for (const entry of metaWrapped) {
      ctx.fillStyle = '#8B5E34';
      ctx.font = '600 24px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(entry.label, cardX + paddingX + 24, my + 2);

      ctx.fillStyle = '#1C1917';
      ctx.font = '500 26px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
      for (const line of entry.lines) {
        ctx.fillText(line, cardX + paddingX + 96, my);
        my += 38;
      }
      my += 12;
    }
    y += metaInnerH;
  }

  // Summary
  if (summaryLines.length > 0) {
    y += 28;
    ctx.fillStyle = '#44403C';
    ctx.font = '400 28px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
    for (const line of summaryLines) {
      ctx.fillText(line, cardX + paddingX, y);
      y += 44;
    }
  }

  // Footer with QR code
  const footerY = cardY + cardH - footerH;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(cardX, footerY, cardW, footerH);
  ctx.fillStyle = '#E5DFD3';
  ctx.fillRect(cardX, footerY, cardW, 1);

  ctx.fillStyle = '#1C1917';
  ctx.font = '600 28px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('长按识别或微信扫码查看详情', cardX + paddingX, footerY + 68);

  ctx.fillStyle = '#78716C';
  ctx.font = '400 22px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('欢迎转发分享至微信好友或朋友圈', cardX + paddingX, footerY + 112);

  ctx.fillStyle = '#A8A29E';
  ctx.font = '400 18px "IBM Plex Mono", monospace';
  const hostDisplay = shareUrl.replace(/^https?:\/\//, '').split('?')[0].replace(/\/$/, '');
  ctx.fillText(hostDisplay, cardX + paddingX, footerY + 150);

  if (qrImg) {
    const qrSize = 152;
    const qrX = cardX + cardW - paddingX - qrSize;
    const qrY = footerY + (footerH - qrSize) / 2;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12);
    ctx.strokeStyle = '#E5DFD3';
    ctx.lineWidth = 1;
    ctx.strokeRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12);
    ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
  }

  ctx.restore();

  // Outer hairline border around card
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 20);
  ctx.strokeStyle = '#DFD8C8';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  return canvas.toDataURL('image/png');
}
