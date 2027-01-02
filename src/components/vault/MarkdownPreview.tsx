'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export function MarkdownPreview({ content }: { content: string }) {
  if (!content.trim()) {
    return (
      <p className="font-body text-[13px] text-on-surface-muted">
        Nothing to preview yet.
      </p>
    );
  }
  return (
    <div className="prose prose-invert max-w-none space-y-3 font-body text-[14px] leading-6 text-on-surface [&_a]:text-sky-300 [&_a]:underline [&_code]:rounded [&_code]:bg-surface-container-high [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_h1]:font-headline [&_h1]:text-[20px] [&_h2]:font-headline [&_h2]:text-[17px] [&_h3]:font-headline [&_h3]:text-[15px] [&_li]:ml-4 [&_ul]:list-disc [&_ol]:list-decimal [&_blockquote]:border-l-2 [&_blockquote]:border-outline [&_blockquote]:pl-3 [&_blockquote]:text-on-surface-variant">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}
