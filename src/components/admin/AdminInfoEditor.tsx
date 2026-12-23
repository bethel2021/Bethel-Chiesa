import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import {
  useChurchAdminActions,
  usePublicChurchData,
} from '../../context/ChurchDataContext';
import { FIELD_LIMITS } from '../../data/cacheConfig';
import { DEFAULT_VISITOR_INTRO_DESC, type ChurchInfo } from '../../data/churchData';
import { normalizeSiteTheme, SITE_THEMES } from '../../data/themes';
import { normalizeChurchInfo } from '../../utils/churchNormalization';
import {
  AdminPanelHeader,
  FieldLabel,
  getFriendlyAdminError,
  inputClass,
  StatusBanner,
  textareaClass,
} from './AdminSharedUI';
import { ImageFieldControl } from './ImageFieldControl';

export function AdminInfoEditor() {
  const { churchInfo } = usePublicChurchData();
  const { saveChurchInfo } = useChurchAdminActions();
  const normalizedSource = useMemo(() => normalizeChurchInfo(churchInfo), [churchInfo]);
  const [form, setForm] = useState<ChurchInfo>(normalizedSource);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  useEffect(() => {
    setForm(normalizedSource);
  }, [normalizedSource]);

  const isDirty = useMemo(
    () => JSON.stringify(normalizeChurchInfo(form)) !== JSON.stringify(normalizedSource),
    [form, normalizedSource]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      await saveChurchInfo(form);
      setStatus({ type: 'success', message: '教会简介、主视觉与联系方式已保存并同步到首页。' });
    } catch (err) {
      setStatus({
        type: 'error',
        message: getFriendlyAdminError(err, '保存失败，请确认管理员权限与字段长度。'),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      <AdminPanelHeader
        title="教会简介与基本信息"
        description="编辑首屏主视觉、教会历史简介、四项核心异象、堂址及教牧联系电话。"
        action={
          <div className="flex items-center gap-3">
            {isDirty && (
              <span className="text-[11px] font-medium text-[#9A5B13] bg-[#FEF3C7] border border-[#F59E0B]/40 px-2.5 py-1 rounded">
                有未保存修改
              </span>
            )}
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              {saving ? '正在保存…' : '保存全部更改'}
            </button>
          </div>
        }
      />

      {isDirty && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-md border border-[#F59E0B]/40 bg-[#FFFBEB] text-xs text-[#92400E]"
        >
          有尚未保存的更改，离开或切换模块前请记得点击保存。
        </div>
      )}

      <StatusBanner status={status} onClear={() => setStatus(null)} />

      {/* Block 1: Hero & Identity */}
      <div className="bg-white border border-[#E5DFD3] rounded-lg p-6 space-y-4">
        <h3 className="font-editorial text-lg font-semibold text-[#1C1917] pb-2 border-b border-[#EFEAE0]">
          1. 教会名称与首屏主视觉
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FieldLabel label="教会名称">
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.churchInfo.name}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
          <FieldLabel label="创立年份标示">
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.churchInfo.founded}
              value={form.founded}
              onChange={(e) => setForm({ ...form, founded: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <FieldLabel label="首屏主经文引语">
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.churchInfo.scriptureQuote}
                value={form.scriptureQuote}
                onChange={(e) => setForm({ ...form, scriptureQuote: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
          </div>
          <FieldLabel label="经文出处">
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.churchInfo.scriptureRef}
              value={form.scriptureRef}
              onChange={(e) => setForm({ ...form, scriptureRef: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
        </div>

        <FieldLabel label="首屏邀请副标题">
          <input
            type="text"
            required
            maxLength={FIELD_LIMITS.churchInfo.heroSubtitle}
            value={form.heroSubtitle}
            onChange={(e) => setForm({ ...form, heroSubtitle: e.target.value })}
            className={inputClass}
          />
        </FieldLabel>

        <div className="grid grid-cols-1 gap-4 pt-1">
          <ImageFieldControl
            label="主堂主视觉图片"
            value={form.heroImage}
            onChange={(nextUrl) => setForm({ ...form, heroImage: nextUrl })}
            previewAspect="landscape"
            preset="hero"
            hint="自动缩放至 1920px 并压缩为轻量 WebP（支持 20 MB 内 JPG / PNG / WebP）"
            required
          />
          <ImageFieldControl
            label="教会简介团契图片"
            value={form.fellowshipImage}
            onChange={(nextUrl) => setForm({ ...form, fellowshipImage: nextUrl })}
            previewAspect="landscape"
            preset="banner"
            hint="自动缩放至 1440px 并压缩为轻量 WebP（支持 20 MB 内 JPG / PNG / WebP）"
            required
          />
          <ImageFieldControl
            label="同工团队合影图片"
            value={form.churchTeamImage}
            onChange={(nextUrl) => setForm({ ...form, churchTeamImage: nextUrl })}
            previewAspect="landscape"
            preset="banner"
            hint="自动缩放至 1440px 并压缩为轻量 WebP（支持 20 MB 内 JPG / PNG / WebP）"
            required
          />
        </div>

        <div className="pt-4 border-t border-[#EFEAE0]">
          <p className="text-xs font-medium text-[#292524] mb-1">
            网页主题样式（全站默认）
          </p>
          <p className="text-xs text-[#78716C] mb-3">
            切换后保留所有版块结构与排版不变，仅更新全站配色氛围（保存后所有访客默认可见）。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {SITE_THEMES.map((option) => {
              const selected = normalizeSiteTheme(form.siteTheme) === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setForm({ ...form, siteTheme: option.id })}
                  aria-pressed={selected}
                  className={`text-left rounded-md border p-3 transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#1E3A5F] bg-[#FAF8F4] ring-1 ring-[#1E3A5F]'
                      : 'border-[#E5DFD3] bg-white hover:border-[#D6CFC2]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="inline-flex items-center -space-x-1" aria-hidden="true">
                      {option.swatches.map((hex, idx) => (
                        <span
                          key={`${option.id}-info-dot-${idx}`}
                          className="w-3.5 h-3.5 rounded-full border border-white shadow-xs"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    {selected && <Check className="w-3.5 h-3.5 text-[#1E3A5F]" />}
                  </div>
                  <p className="text-xs font-semibold text-[#1C1917]">{option.name}</p>
                  <p className="text-[11px] text-[#78716C] mt-0.5">{option.subtitle}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Block 2: Intro Paragraphs & Core Values */}
      <div className="bg-white border border-[#E5DFD3] rounded-lg p-6 space-y-5">
        <div className="flex items-center justify-between pb-2 border-b border-[#EFEAE0]">
          <h3 className="font-editorial text-lg font-semibold text-[#1C1917]">
            2. 教会简介正文与年度主题经文
          </h3>
          <button
            type="button"
            onClick={() =>
              form.introParagraphs.length < FIELD_LIMITS.churchInfo.introParagraphMaxCount &&
              setForm({ ...form, introParagraphs: [...form.introParagraphs, ''] })
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            添加简介段落
          </button>
        </div>

        <div className="space-y-3">
          {form.introParagraphs.map((para, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <textarea
                rows={3}
                maxLength={FIELD_LIMITS.churchInfo.introParagraphLen}
                value={para}
                onChange={(e) => {
                  const next = [...form.introParagraphs];
                  next[idx] = e.target.value;
                  setForm({ ...form, introParagraphs: next });
                }}
                placeholder={`第 ${idx + 1} 段教会简介`}
                className={textareaClass}
              />
              {form.introParagraphs.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = form.introParagraphs.filter((_, i) => i !== idx);
                    setForm({ ...form, introParagraphs: next });
                  }}
                  aria-label="删除段落"
                  className="p-2 text-[#78716C] hover:text-[#9A3412] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="md:col-span-2">
            <FieldLabel label="年度主题经文">
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.churchInfo.themeVerse}
                value={form.themeVerse}
                onChange={(e) => setForm({ ...form, themeVerse: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
          </div>
          <FieldLabel label="主题经文出处">
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.churchInfo.themeVerseRef}
              value={form.themeVerseRef}
              onChange={(e) => setForm({ ...form, themeVerseRef: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
        </div>

        <div className="pt-4 border-t border-[#EFEAE0]">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-medium text-[#292524]">
              核心异象条目（最多 {FIELD_LIMITS.churchInfo.coreValuesMaxCount} 项）
            </span>
            <button
              type="button"
              onClick={() =>
                form.coreValues.length < FIELD_LIMITS.churchInfo.coreValuesMaxCount &&
                setForm({
                  ...form,
                  coreValues: [
                    ...form.coreValues,
                    {
                      index: String(form.coreValues.length + 1).padStart(2, '0'),
                      title: '',
                      description: '',
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              添加异象条目
            </button>
          </div>

          <div className="space-y-3">
            {form.coreValues.map((cv, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start bg-[#FAF8F4] p-3 rounded border border-[#EFEAE0]"
              >
                <div className="md:col-span-2">
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.churchInfo.coreValueIndex}
                    value={cv.index}
                    onChange={(e) => {
                      const next = [...form.coreValues];
                      next[idx] = { ...cv, index: e.target.value };
                      setForm({ ...form, coreValues: next });
                    }}
                    placeholder="序号"
                    className={inputClass}
                  />
                </div>
                <div className="md:col-span-3">
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.churchInfo.coreValueTitle}
                    value={cv.title}
                    onChange={(e) => {
                      const next = [...form.coreValues];
                      next[idx] = { ...cv, title: e.target.value };
                      setForm({ ...form, coreValues: next });
                    }}
                    placeholder="异象标题"
                    className={inputClass}
                  />
                </div>
                <div className="md:col-span-6">
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.churchInfo.coreValueDescription}
                    value={cv.description}
                    onChange={(e) => {
                      const next = [...form.coreValues];
                      next[idx] = { ...cv, description: e.target.value };
                      setForm({ ...form, coreValues: next });
                    }}
                    placeholder="简要说明"
                    className={inputClass}
                  />
                </div>
                <div className="md:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const next = form.coreValues.filter((_, i) => i !== idx);
                      setForm({ ...form, coreValues: next });
                    }}
                    aria-label="删除异象"
                    className="p-2 text-[#78716C] hover:text-[#9A3412] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Block 3: Address & Pastoral Phone */}
      <div className="bg-white border border-[#E5DFD3] rounded-lg p-6 space-y-4">
        <h3 className="font-editorial text-lg font-semibold text-[#1C1917] pb-2 border-b border-[#EFEAE0]">
          3. 堂址与教牧联系电话
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <FieldLabel label="完整堂址">
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.churchInfo.address}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
          </div>
          <FieldLabel label="简称（用于顶部/导览条）">
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.churchInfo.shortAddress}
              value={form.shortAddress}
              onChange={(e) => setForm({ ...form, shortAddress: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
        </div>

        <FieldLabel
          label="联系电话"
          hint="支持填写多人电话（换行、用「/」或空格分隔均可），手机端将自动分行显示"
        >
          <textarea
            rows={2}
            required
            maxLength={FIELD_LIMITS.churchInfo.pastoralPhone}
            value={form.pastoralPhone}
            onChange={(e) => setForm({ ...form, pastoralPhone: e.target.value })}
            className={textareaClass}
          />
        </FieldLabel>

        <FieldLabel
          label="来访登记与代祷说明文字"
          hint="显示在首页「新朋友来访登记与代祷联系」标题下方，留空则隐藏该段文字"
        >
          <textarea
            rows={3}
            maxLength={FIELD_LIMITS.churchInfo.visitorIntroDesc}
            value={
              typeof form.visitorIntroDesc === 'string'
                ? form.visitorIntroDesc
                : DEFAULT_VISITOR_INTRO_DESC
            }
            onChange={(e) => setForm({ ...form, visitorIntroDesc: e.target.value })}
            placeholder={DEFAULT_VISITOR_INTRO_DESC}
            className={textareaClass}
          />
        </FieldLabel>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
        >
          {saving ? '正在保存…' : '保存教会简介与基本信息'}
        </button>
      </div>
    </form>
  );
}
