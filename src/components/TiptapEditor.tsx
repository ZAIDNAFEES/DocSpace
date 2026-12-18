import React, { useEffect, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import LinkExtension from '@tiptap/extension-link';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Underline as UnderlineIcon,
  Undo2,
  Unlink,
} from 'lucide-react';

interface TiptapEditorProps {
  initialContent: string;
  editable: boolean;
  externalContentVersion: number;
  wideLayout?: boolean;
  paperHeader?: React.ReactNode;
  paperFooter?: React.ReactNode;
  onContentChange: (html: string) => void;
}

const TEXT_COLOR_SWATCHES = [
  { label: 'Default', value: '' },
  { label: 'Slate', value: '#475467' },
  { label: 'Blue', value: '#356AE6' },
  { label: 'Emerald', value: '#059669' },
  { label: 'Amber', value: '#D97706' },
  { label: 'Crimson', value: '#DC2626' },
  { label: 'Violet', value: '#7C3AED' },
];

const HIGHLIGHT_SWATCHES = [
  { label: 'None', value: '' },
  { label: 'Yellow', value: '#FEF08A' },
  { label: 'Blue', value: '#DBEAFE' },
  { label: 'Mint', value: '#D1FAE5' },
  { label: 'Rose', value: '#FCE7F3' },
  { label: 'Lavender', value: '#EDE9FE' },
];

function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function TiptapEditor({
  initialContent,
  editable,
  externalContentVersion,
  wideLayout = false,
  paperHeader,
  paperFooter,
  onContentChange,
}: TiptapEditorProps) {
  const [activeBar, setActiveBar] = useState<'none' | 'link' | 'color' | 'highlight'>('none');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState('');

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: false,
        underline: false,
      }),
      Underline,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      LinkExtension.configure({
        openOnClick: !editable,
        autolink: true,
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
          target: '_blank',
        },
      }),
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
      Placeholder.configure({
        placeholder: editable
          ? 'Start writing your document...'
          : 'This document has no content yet.',
      }),
    ],
    content: initialContent || '<p></p>',
    editable,
    onUpdate: ({ editor: currentEditor }) => {
      onContentChange(currentEditor.getHTML());
    },
  });

  useEffect(() => {
    if (editor && editor.isEditable !== editable) {
      editor.setEditable(editable);
      if (!editable) setActiveBar('none');
    }
  }, [editor, editable]);

  useEffect(() => {
    if (!editor) return;
    const currentHtml = editor.getHTML();
    if (initialContent !== currentHtml) {
      editor.commands.setContent(initialContent || '<p></p>', { emitUpdate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalContentVersion]);

  if (!editor) {
    return (
      <div
        className={`mx-auto bg-white border border-[#E4E7EC] rounded-xl docspace-paper p-5 sm:p-12 min-h-[420px] sm:min-h-[680px] animate-pulse ${
          wideLayout ? 'max-w-[980px]' : 'max-w-[820px]'
        }`}
      />
    );
  }

  const openLinkPopover = () => {
    const previousUrl = (editor.getAttributes('link').href as string | undefined) || '';
    setLinkUrl(previousUrl);
    setLinkError('');
    setActiveBar((prev) => (prev === 'link' ? 'none' : 'link'));
  };

  const applyLink = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setActiveBar('none');
      return;
    }
    if (!isSafeLinkUrl(trimmed)) {
      setLinkError('Enter a valid http:// or https:// URL.');
      return;
    }
    const normalized =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : `https://${trimmed}`;

    editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
    setActiveBar('none');
    setLinkError('');
  };

  const activeBlockValue = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
    ? 'h2'
    : editor.isActive('heading', { level: 3 })
    ? 'h3'
    : 'p';

  const handleBlockStyleChange = (val: string) => {
    if (val === 'p') editor.chain().focus().setParagraph().run();
    if (val === 'h1') editor.chain().focus().setHeading({ level: 1 }).run();
    if (val === 'h2') editor.chain().focus().setHeading({ level: 2 }).run();
    if (val === 'h3') editor.chain().focus().setHeading({ level: 3 }).run();
  };

  const activeTextColor = (editor.getAttributes('textStyle').color as string | undefined) || '';
  const activeHighlight = (editor.getAttributes('highlight').color as string | undefined) || '';

  const toolbarBtn = (
    active: boolean,
    disabled: boolean,
    onClick: () => void,
    label: string,
    icon: React.ReactNode
  ) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || !editable}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`shrink-0 min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-2 sm:p-1.5 rounded-md transition-colors duration-150 disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#356AE6]/40 ${
        active
          ? 'bg-[#EEF2FF] text-[#356AE6] border border-[#D0DBFB]'
          : 'text-[#475467] hover:text-[#20242C] hover:bg-[#F2F4F7] border border-transparent'
      }`}
    >
      {icon}
    </button>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Dedicated Formatting Toolbar */}
      {editable && (
        <div
          className={`docspace-no-print mx-auto bg-white border border-[#E4E7EC] rounded-xl shadow-2xs sticky top-14 sm:top-[64px] z-20 ${
            wideLayout ? 'max-w-[980px]' : 'max-w-[820px]'
          }`}
        >
          <div className="px-2 sm:px-3 py-1.5 flex flex-nowrap sm:flex-wrap items-center justify-start sm:justify-center gap-1 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-0.5 pr-2 border-r border-[#EAECF0] shrink-0">
              {toolbarBtn(
                false,
                !editor.can().undo(),
                () => editor.chain().focus().undo().run(),
                'Undo (Ctrl+Z)',
                <Undo2 className="w-4 h-4" />
              )}
              {toolbarBtn(
                false,
                !editor.can().redo(),
                () => editor.chain().focus().redo().run(),
                'Redo (Ctrl+Shift+Z)',
                <Redo2 className="w-4 h-4" />
              )}
            </div>

            <div className="flex items-center gap-1 px-2 border-r border-[#EAECF0] shrink-0">
              <select
                value={activeBlockValue}
                onChange={(e) => handleBlockStyleChange(e.target.value)}
                aria-label="Text style"
                className="px-2 py-1 text-base sm:text-xs font-medium text-[#20242C] bg-[#F8F9FB] border border-[#E4E7EC] rounded-md focus:outline-none focus:border-[#356AE6]"
              >
                <option value="p">Normal text</option>
                <option value="h1">Heading 1</option>
                <option value="h2">Heading 2</option>
                <option value="h3">Heading 3</option>
              </select>

              <div className="hidden sm:flex items-center gap-0.5">
                {toolbarBtn(
                  editor.isActive('heading', { level: 1 }),
                  false,
                  () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
                  'Heading 1',
                  <Heading1 className="w-4 h-4" />
                )}
                {toolbarBtn(
                  editor.isActive('heading', { level: 2 }),
                  false,
                  () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
                  'Heading 2',
                  <Heading2 className="w-4 h-4" />
                )}
                {toolbarBtn(
                  editor.isActive('heading', { level: 3 }),
                  false,
                  () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
                  'Heading 3',
                  <Heading3 className="w-4 h-4" />
                )}
              </div>
            </div>

            <div className="flex items-center gap-0.5 px-2 border-r border-[#EAECF0] shrink-0">
              {toolbarBtn(
                editor.isActive('bold'),
                false,
                () => editor.chain().focus().toggleBold().run(),
                'Bold (Ctrl+B)',
                <Bold className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive('italic'),
                false,
                () => editor.chain().focus().toggleItalic().run(),
                'Italic (Ctrl+I)',
                <Italic className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive('underline'),
                false,
                () => editor.chain().focus().toggleUnderline().run(),
                'Underline (Ctrl+U)',
                <UnderlineIcon className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive('code'),
                false,
                () => editor.chain().focus().toggleCode().run(),
                'Inline Code',
                <Code className="w-4 h-4" />
              )}
            </div>

            {/* Text Color & Highlight */}
            <div className="flex items-center gap-0.5 px-2 border-r border-[#EAECF0] shrink-0">
              {toolbarBtn(
                activeBar === 'color' || Boolean(activeTextColor),
                false,
                () => setActiveBar((prev) => (prev === 'color' ? 'none' : 'color')),
                'Text Color',
                <span className="relative flex flex-col items-center">
                  <Baseline className="w-4 h-4" />
                  <span
                    className="w-3 h-0.5 rounded-full -mt-0.5"
                    style={{ backgroundColor: activeTextColor || '#20242C' }}
                  />
                </span>
              )}
              {toolbarBtn(
                activeBar === 'highlight' || editor.isActive('highlight'),
                false,
                () => setActiveBar((prev) => (prev === 'highlight' ? 'none' : 'highlight')),
                'Highlight Color',
                <span className="relative flex flex-col items-center">
                  <Highlighter className="w-4 h-4" />
                  <span
                    className="w-3 h-0.5 rounded-full -mt-0.5"
                    style={{ backgroundColor: activeHighlight || '#FACC15' }}
                  />
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 px-2 border-r border-[#EAECF0] shrink-0">
              {toolbarBtn(
                editor.isActive({ textAlign: 'left' }),
                false,
                () => editor.chain().focus().setTextAlign('left').run(),
                'Align Left',
                <AlignLeft className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive({ textAlign: 'center' }),
                false,
                () => editor.chain().focus().setTextAlign('center').run(),
                'Align Center',
                <AlignCenter className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive({ textAlign: 'right' }),
                false,
                () => editor.chain().focus().setTextAlign('right').run(),
                'Align Right',
                <AlignRight className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive({ textAlign: 'justify' }),
                false,
                () => editor.chain().focus().setTextAlign('justify').run(),
                'Justify',
                <AlignJustify className="w-4 h-4" />
              )}
            </div>

            <div className="flex items-center gap-0.5 px-2 border-r border-[#EAECF0] shrink-0">
              {toolbarBtn(
                editor.isActive('bulletList'),
                false,
                () => editor.chain().focus().toggleBulletList().run(),
                'Bullet List',
                <List className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive('orderedList'),
                false,
                () => editor.chain().focus().toggleOrderedList().run(),
                'Numbered List',
                <ListOrdered className="w-4 h-4" />
              )}
              {toolbarBtn(
                editor.isActive('blockquote'),
                false,
                () => editor.chain().focus().toggleBlockquote().run(),
                'Blockquote',
                <Quote className="w-4 h-4" />
              )}
              {toolbarBtn(
                false,
                false,
                () => editor.chain().focus().setHorizontalRule().run(),
                'Horizontal Divider',
                <Minus className="w-4 h-4" />
              )}
            </div>

            <div className="flex items-center gap-0.5 pl-1 pr-1 shrink-0">
              {toolbarBtn(
                editor.isActive('link') || activeBar === 'link',
                false,
                openLinkPopover,
                'Insert or Edit Link',
                <Link2 className="w-4 h-4" />
              )}
              {editor.isActive('link') &&
                toolbarBtn(
                  false,
                  false,
                  () => editor.chain().focus().unsetLink().run(),
                  'Remove Link',
                  <Unlink className="w-4 h-4" />
                )}
              {toolbarBtn(
                false,
                false,
                () => {
                  editor.chain().focus().unsetAllMarks().clearNodes().run();
                  setActiveBar('none');
                },
                'Clear Formatting',
                <RemoveFormatting className="w-4 h-4" />
              )}
            </div>
          </div>

          {/* Text Color Picker Strip */}
          {activeBar === 'color' && (
            <div className="px-3 sm:px-4 py-2 bg-[#F8F9FB] border-t border-[#EAECF0] rounded-b-xl flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[#667085] mr-1">Text color:</span>
                {TEXT_COLOR_SWATCHES.map((swatch) => {
                  const selected = activeTextColor.toLowerCase() === swatch.value.toLowerCase();
                  return (
                    <button
                      key={swatch.label}
                      type="button"
                      onClick={() => {
                        if (!swatch.value) {
                          editor.chain().focus().unsetColor().run();
                        } else {
                          editor.chain().focus().setColor(swatch.value).run();
                        }
                        setActiveBar('none');
                      }}
                      title={swatch.label}
                      aria-label={`Set text color ${swatch.label}`}
                      className={`min-h-[30px] px-2 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors ${
                        selected
                          ? 'bg-white border-[#356AE6] text-[#20242C] shadow-2xs'
                          : 'bg-white border-[#E4E7EC] text-[#475467] hover:border-[#D0D5DD]'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-black/10 shrink-0"
                        style={{ backgroundColor: swatch.value || '#20242C' }}
                      />
                      <span>{swatch.label}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setActiveBar('none')}
                className="text-[11px] text-[#667085] hover:text-[#20242C] px-2 py-1"
              >
                Done
              </button>
            </div>
          )}

          {/* Highlight Color Picker Strip */}
          {activeBar === 'highlight' && (
            <div className="px-3 sm:px-4 py-2 bg-[#F8F9FB] border-t border-[#EAECF0] rounded-b-xl flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[#667085] mr-1">Highlight:</span>
                {HIGHLIGHT_SWATCHES.map((swatch) => {
                  const selected = activeHighlight.toLowerCase() === swatch.value.toLowerCase();
                  return (
                    <button
                      key={swatch.label}
                      type="button"
                      onClick={() => {
                        if (!swatch.value) {
                          editor.chain().focus().unsetHighlight().run();
                        } else {
                          editor.chain().focus().setHighlight({ color: swatch.value }).run();
                        }
                        setActiveBar('none');
                      }}
                      title={swatch.label}
                      aria-label={`Set highlight ${swatch.label}`}
                      className={`min-h-[30px] px-2 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 border transition-colors ${
                        selected
                          ? 'bg-white border-[#356AE6] text-[#20242C] shadow-2xs'
                          : 'bg-white border-[#E4E7EC] text-[#475467] hover:border-[#D0D5DD]'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-sm border border-black/15 shrink-0"
                        style={{ backgroundColor: swatch.value || '#FFFFFF' }}
                      />
                      <span>{swatch.label}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setActiveBar('none')}
                className="text-[11px] text-[#667085] hover:text-[#20242C] px-2 py-1"
              >
                Done
              </button>
            </div>
          )}

          {/* Link Editor Bar */}
          {activeBar === 'link' && (
            <form
              onSubmit={applyLink}
              className="px-3 sm:px-4 py-2.5 bg-[#F8F9FB] border-t border-[#EAECF0] rounded-b-xl flex flex-wrap items-center gap-2"
            >
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://example.com"
                className="flex-1 min-w-0 sm:min-w-[220px] w-full sm:w-auto px-3 py-2 sm:py-1.5 text-base sm:text-sm bg-white border border-[#D0D5DD] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#356AE6]/15 focus:border-[#356AE6]"
                autoFocus
              />
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="submit"
                  className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-medium text-white bg-[#356AE6] hover:bg-[#2957C8] rounded-lg transition-colors whitespace-nowrap"
                >
                  Apply Link
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveBar('none');
                    setLinkError('');
                  }}
                  className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-medium text-[#344054] hover:text-[#20242C] bg-white border border-[#E4E7EC] rounded-lg whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
              {linkError && <span className="text-xs text-[#B42318] w-full">{linkError}</span>}
            </form>
          )}
        </div>
      )}

      {/* Centered Paper-Like Document Surface */}
      <div
        className={`mx-auto bg-white border border-[#E4E7EC] rounded-xl docspace-paper overflow-hidden transition-all ${
          wideLayout ? 'max-w-[980px]' : 'max-w-[820px]'
        }`}
      >
        {paperHeader && (
          <div className="px-5 sm:px-14 pt-6 sm:pt-9 pb-4 sm:pb-5 border-b border-[#F2F4F7]">
            {paperHeader}
          </div>
        )}
        <div
          className={`docspace-editor px-5 sm:px-14 py-6 sm:py-11 bg-white ${
            wideLayout ? 'docspace-editor-wide' : ''
          }`}
        >
          <EditorContent editor={editor} />
        </div>
        {paperFooter && (
          <div className="docspace-no-print px-5 sm:px-14 py-3.5 bg-[#FAFBFD] border-t border-[#F2F4F7]">
            {paperFooter}
          </div>
        )}
      </div>
    </div>
  );
}

