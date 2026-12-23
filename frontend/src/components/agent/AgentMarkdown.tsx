import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import CodeBlock from '../CodeBlock';
import { normalizeAgentMarkdown } from '../../pages/agentMarkdown';
import { isExternalMarkdownHref, sanitizeMarkdownHref } from '../../pages/markdownSecurity';

interface AgentMarkdownProps {
  content: string;
}

export default function AgentMarkdown({ content }: AgentMarkdownProps) {
  return (
    <div className="agent-markdown prose prose-slate dark:prose-invert prose-sm max-w-none break-words [overflow-wrap:anywhere]">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h3 className="!mt-0 !mb-3 !text-lg !font-bold !leading-snug text-slate-900 dark:text-white">{children}</h3>,
          h2: ({ children }) => <h3 className="!mt-4 !mb-2 !text-base !font-bold !leading-snug text-slate-900 dark:text-white">{children}</h3>,
          h3: ({ children }) => <h4 className="!mt-4 !mb-2 !text-sm !font-bold !leading-snug text-primary-700 dark:text-primary-300">{children}</h4>,
          p: ({ children }) => <p className="!my-2 leading-7">{children}</p>,
          ul: ({ children }) => <ul className="!my-2 !pl-5 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="!my-2 !pl-5 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="leading-7 [&>p]:!my-0">{children}</li>,
          blockquote: ({ children }) => <blockquote className="!my-3 border-l-4 border-primary-300 dark:border-primary-600 bg-primary-50/70 dark:bg-primary-900/20 px-3 py-2 text-slate-600 dark:text-slate-300">{children}</blockquote>,
          hr: () => <hr className="!my-4 border-slate-200 dark:border-slate-600" />,
          a: ({ href, title, children }) => {
            const safeHref = sanitizeMarkdownHref(href);
            const external = isExternalMarkdownHref(safeHref);
            return (
              <a
                href={safeHref}
                title={title}
                target={external ? '_blank' : undefined}
                rel={external ? 'noreferrer noopener' : undefined}
              >
                {children}
              </a>
            );
          },
          code: ({ className, children }) => {
            const match = /language-(\w+)/.exec(className || '');
            if (!match) {
              return (
                <code className="bg-slate-200/80 dark:bg-slate-600 text-primary-600 dark:text-primary-300 px-1.5 py-0.5 rounded-md text-sm font-normal">
                  {children}
                </code>
              );
            }
            return (
              <CodeBlock language={match[1]}>
                {String(children).replace(/\n$/, '')}
              </CodeBlock>
            );
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {normalizeAgentMarkdown(content)}
      </ReactMarkdown>
    </div>
  );
}
