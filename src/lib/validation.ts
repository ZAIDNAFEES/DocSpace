import type { Timestamp } from 'firebase/firestore';

export const DOC_TITLE_MAX_LENGTH = 200;
export const DOC_CONTENT_MAX_LENGTH = 500000;
export const DISPLAY_NAME_MAX_LENGTH = 100;
export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export const ALLOWED_FILE_MIMES: Record<string, { label: string; extensions: string[] }> = {
  'application/pdf': { label: 'PDF', extensions: ['.pdf'] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    label: 'DOCX',
    extensions: ['.docx'],
  },
  'text/plain': { label: 'TXT', extensions: ['.txt'] },
  'image/png': { label: 'PNG', extensions: ['.png'] },
  'image/jpeg': { label: 'JPEG', extensions: ['.jpg', '.jpeg'] },
  'image/webp': { label: 'WEBP', extensions: ['.webp'] },
  'image/gif': { label: 'GIF', extensions: ['.gif'] },
};

export const ACCEPT_FILE_ATTRIBUTE =
  '.pdf,.docx,.txt,.png,.jpg,.jpeg,.webp,.gif,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/png,image/jpeg,image/webp,image/gif';

export function resolveFileMimeType(file: File): string {
  if (file.type && ALLOWED_FILE_MIMES[file.type]) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  for (const [mime, info] of Object.entries(ALLOWED_FILE_MIMES)) {
    if (info.extensions.some((ext) => lower.endsWith(ext))) {
      return mime;
    }
  }
  return file.type || '';
}

export function validateFileSelection(file: File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: 'No file selected.' };
  }
  if (file.size <= 0) {
    return { valid: false, error: 'Cannot upload an empty file.' };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `File "${file.name}" is ${formatBytes(file.size)}, which exceeds the 10 MB limit.`,
    };
  }

  const resolvedMime = resolveFileMimeType(file);
  const mimeEntry = ALLOWED_FILE_MIMES[resolvedMime];
  if (!mimeEntry) {
    return {
      valid: false,
      error: `Unsupported file type (${file.type || 'unknown'}). Allowed: PDF, DOCX, TXT, PNG, JPG, WEBP, GIF.`,
    };
  }

  const lowerName = file.name.toLowerCase();
  const hasMatchingExt = mimeEntry.extensions.some((ext) => lowerName.endsWith(ext));
  if (!hasMatchingExt) {
    return {
      valid: false,
      error: `File extension for "${file.name}" does not match its detected type (${mimeEntry.label}).`,
    };
  }

  return { valid: true };
}

export function isSafeHttpUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeInternalRedirectPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  return trimmed;
}

export function sanitizeHtmlContent(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, '')
    .replace(/<math\b[^<]*(?:(?!<\/math>)<[^<]*)*<\/math>/gi, '')
    .replace(/<\/?(iframe|object|embed|applet|form|input|button|meta|link|base|svg|math)\b[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /\b(href|src|xlink:href|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
      (_full, attr: string, dq?: string, sq?: string, uq?: string) => {
        const rawVal = dq ?? sq ?? uq ?? '';
        const normalized = rawVal
          .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
          .replace(/&#(\d+);?/g, (_, dec) => String.fromCharCode(Number(dec)))
          .replace(/[\u0000-\u0020\s]+/g, '')
          .toLowerCase();
        if (/^(?:javascript|vbscript|data):/.test(normalized)) {
          return `${attr}="#"`;
        }
        const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : '"';
        return `${attr}=${quote}${rawVal}${quote}`;
      }
    )
    .replace(
      /\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi,
      (_full, quote: string, styleBody: string) => {
        if (/(?:expression|url|-moz-binding|behavior)\s*\(|@import/i.test(styleBody)) {
          return '';
        }
        return ` style=${quote}${styleBody}${quote}`;
      }
    );
}


export function extractExcerptAndWordCount(html: string): {
  plainTextExcerpt: string;
  wordCount: number;
  charCount: number;
} {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

  const words = text ? text.split(/\s+/).filter(Boolean) : [];
  return {
    plainTextExcerpt: text.slice(0, 280),
    wordCount: Math.min(words.length, 200000),
    charCount: text.length,
  };
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function sha256EmailHash(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateId(prefix = ''): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return prefix ? `${prefix}_${hex}` : hex;
}

export function generateShareToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(ts: Timestamp | Date | string | null | undefined): string {
  if (!ts) return 'Just now';
  let date: Date;
  if (typeof ts === 'string') {
    date = new Date(ts);
  } else if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts.toDate === 'function') {
    date = ts.toDate();
  } else {
    return 'Just now';
  }

  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60_000) return 'Just now';
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function getFriendlyErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string };
      if (parsed && typeof parsed.error === 'string') {
        if (parsed.error.includes('Missing or insufficient permissions')) {
          return 'You do not have permission to perform this action.';
        }
        return parsed.error;
      }
    } catch {
      // Not a JSON FirestoreErrorInfo string
    }
    return err.message;
  }
  return 'An unexpected error occurred.';
}
