import { Fragment, type ReactNode } from 'react'

/**
 * A translated text as React nodes: *emphasis* becomes <em> (the only markup a translation carries), and each {name}
 * left in the text (t() was not given it) becomes slots[name], for a link or button inside a sentence:
 *   rich(sentence, { slots: { link: <button>here</button> } })
 */
export function rich(text: string, { em, slots = {} }: { em?: string; slots?: Record<string, ReactNode> } = {}): ReactNode {
  if (!/[*{]/.test(text)) return text
  return (
    <>
      {text.split(/(\*[^*]+\*|\{[A-Za-z0-9_]+\})/g).map((part, i) => {
        if (/^\*[^*]+\*$/.test(part)) return <em key={i} className={em}>{part.slice(1, -1)}</em>
        const slot = /^\{([A-Za-z0-9_]+)\}$/.exec(part)?.[1]
        return <Fragment key={i}>{slot && slot in slots ? slots[slot] : part}</Fragment>
      })}
    </>
  )
}
