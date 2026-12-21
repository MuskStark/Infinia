import type { OutputBundle, Plugin } from 'vite'

type BundleEntry = OutputBundle[string]

const HTML_NAME = 'index.html'

function readSource(entry: { source: string | Uint8Array }): string {
  return typeof entry.source === 'string' ? entry.source : new TextDecoder().decode(entry.source)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function removeTag(html: string, attributeName: 'src' | 'href', fileName: string): string {
  return html.replace(
    new RegExp(
      `<script[^>]*\\s${attributeName}="[^"]*${escapeRegExp(fileName)}"[^>]*>\\s*</script>|<link[^>]*\\s${attributeName}="[^"]*${escapeRegExp(fileName)}"[^>]*>`,
      'i',
    ),
    '',
  )
}

/**
 * Inlines the single JS chunk and the single CSS asset into index.html, so dist/ contains
 * exactly one self-contained file. Written by hand (vite-plugin-singlefile is not installed);
 * the host injects the CSP meta, so none is emitted here.
 */
export function singleFile(): Plugin {
  return {
    name: 'learning-app-single-file',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlEntry = bundle[HTML_NAME]
      if (htmlEntry === undefined || htmlEntry.type !== 'asset') {
        this.error(`single-file: expected an ${HTML_NAME} asset in the bundle`)
        return
      }
      const chunks = Object.entries(bundle).filter((entry): entry is [string, Extract<BundleEntry, { type: 'chunk' }>] => entry[1].type === 'chunk')
      if (chunks.length !== 1) {
        this.error(`single-file: expected exactly one JS chunk, found ${chunks.length}`)
        return
      }
      const [chunkName, chunk] = chunks[0] as [string, Extract<BundleEntry, { type: 'chunk' }>]
      const cssEntries = Object.entries(bundle).filter(
        (entry): entry is [string, Extract<BundleEntry, { type: 'asset' }>] => entry[1].type === 'asset' && entry[0].endsWith('.css'),
      )
      if (cssEntries.length > 1) {
        this.error(`single-file: expected at most one CSS asset, found ${cssEntries.length}`)
        return
      }

      let html = readSource(htmlEntry)
      html = removeTag(html, 'src', chunkName)
      for (const [cssName] of cssEntries) html = removeTag(html, 'href', cssName)

      // `</script` inside the code would close the inline tag early; escape it the same way
      // the classic single-file plugins do.
      const js = chunk.code.replace(/<\/script/gi, '<\\/script')
      const css = cssEntries.length === 1 ? readSource(cssEntries[0]![1]).replace(/<\/style/gi, '<\\/style') : ''
      const styleTag = css === '' ? '' : `<style>${css}</style>`
      const scriptTag = `<script type="module">${js}</script>`
      const injection = `${styleTag}${scriptTag}`
      if (!html.includes('</head>')) {
        this.error('single-file: the built HTML has no </head> to inject into')
        return
      }
      // Function form: the bundle code contains `$'`/`` $` `` sequences that a string
      // replacement would expand into spurious HTML.
      html = html.replace('</head>', () => `${injection}</head>`)

      htmlEntry.source = html
      delete bundle[chunkName]
      for (const [cssName] of cssEntries) delete bundle[cssName]
    },
  }
}
