import * as React from 'react'

/**
 * Test mock for @react-pdf/renderer. The real package renders to a PDF
 * binary stream; tests don't care about pixels — they care whether the
 * component composes the right text and structure. This mock aliases each
 * react-pdf primitive to a plain HTML tag so @testing-library/react can
 * query the rendered tree as DOM.
 *
 * Document  -> div data-pdf="document"
 * Page      -> section data-pdf="page"
 * View      -> div
 * Text      -> span
 * Image     -> img (src forwarded)
 * Link      -> a (src forwarded as href)
 *
 * StyleSheet.create returns its input untouched so style references in
 * source code don't need to be rewritten.
 */
function pass<P extends { children?: React.ReactNode }>(
  tag: keyof React.JSX.IntrinsicElements,
  dataAttr?: string
) {
  return function Mocked(props: P) {
    const { children, ...rest } = props as P & Record<string, unknown>
    const finalProps: Record<string, unknown> = { ...rest }
    if (dataAttr) finalProps['data-pdf'] = dataAttr
    return React.createElement(tag, finalProps, children)
  }
}

export const Document = pass('div', 'document')
export const Page = pass('section', 'page')
export const View = pass('div')
export const Text = pass('span')
export const Image = function Image(props: { src?: string }) {
  return React.createElement('img', { src: props.src })
}
export const Link = function Link(props: { src?: string; children?: React.ReactNode }) {
  return React.createElement('a', { href: props.src }, props.children)
}
export const StyleSheet = {
  create: <T>(s: T): T => s,
}
export const pdf = () => ({
  toBuffer: async () => Buffer.from('mock'),
})
export const Font = {
  register: () => undefined,
}
