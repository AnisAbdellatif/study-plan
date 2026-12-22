import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

// Headings would break into the page outline from inside the chat log, so they render as bold paragraphs.
const heading = ({ children }: { children?: ReactNode }) => <p className="font-semibold">{children}</p>

function webHost(href: string | undefined): string | null {
  try {
    const url = new URL(href ?? '')
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname : null
  } catch {
    return null
  }
}

/** Wide content scrolls by itself. It has nothing focusable inside, so the box takes the keyboard focus. */
function ScrollArea({ className, children }: { className?: string; children: ReactNode }) {
  const { t } = useTranslation('board')
  return (
    <section
      // biome-ignore lint/a11y/noNoninteractiveTabindex: without focus the keyboard cannot scroll it
      tabIndex={0}
      aria-label={t('assistant.scrollArea')}
      className={`overflow-x-auto focus-visible:outline-2 focus-visible:outline-indigo-500 ${className ?? ''}`}
    >
      {children}
    </section>
  )
}

const components: Components = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  ul: ({ children }) => <ul className="list-disc space-y-1 ps-5">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal space-y-1 ps-5">
      {children}
    </ol>
  ),
  // Answers can be steered by prompt injection, so only http(s) links are links, and the real target is always shown.
  a: ({ href, children }) => {
    const host = webHost(href)
    return host ? (
      <>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-indigo-700 underline underline-offset-2 dark:text-indigo-300"
        >
          {children}
        </a>
        <span className="text-xs text-zinc-600 dark:text-zinc-400"> ({host})</span>
      </>
    ) : (
      children
    )
  },
  code: ({ children }) => (
    <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em] dark:bg-zinc-800">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <ScrollArea className="rounded-lg bg-zinc-100 p-2 dark:bg-zinc-800 [&_code]:bg-transparent [&_code]:p-0">
      <pre>{children}</pre>
    </ScrollArea>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-s-2 border-zinc-300 ps-3 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-zinc-200 dark:border-zinc-800" />,
  table: ({ children }) => (
    <ScrollArea>
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </ScrollArea>
  ),
  th: ({ children }) => (
    <th className="border-b border-zinc-300 px-2 py-1 font-semibold dark:border-zinc-700">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-b border-zinc-200 px-2 py-1 align-top dark:border-zinc-800">{children}</td>
  ),
}

/**
 * An assistant answer written in Markdown (GitHub flavour: lists, tables, bold, links). Raw HTML and images are
 * dropped, links open in a new tab. Loaded lazily, so the Markdown parser only downloads with the first answer.
 */
export default function ChatMarkdown({ children }: { children: string }) {
  return (
    <div className="space-y-2 break-words">
      <Markdown remarkPlugins={[remarkGfm]} components={components} skipHtml disallowedElements={['img']}>
        {children}
      </Markdown>
    </div>
  )
}
