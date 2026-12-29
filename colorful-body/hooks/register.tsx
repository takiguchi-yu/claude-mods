import type { Register } from 'claude-code'

import { splitBlocks, splitSpans } from './blocks'
import { linkify } from './links'
import { layoutTable } from './table'

// Colors follow glow's dark style (glamour): xterm-256 numbers in the comments.
const H1_COLOR = '#ffffaf' // 228
const H1_BACKGROUND = '#5f5fff' // 63
const HEADING_COLOR = '#00afff' // 39
const CODE_COLOR = '#ff5f5f' // 203
const CODE_BACKGROUND = '#303030' // 236
// Table rules between body rows and between columns: a fixed dark gray, since dimColor barely shows on light gray text.
const ROW_RULE_COLOR = '#444444' // 238
// The person's own prompt: a bar down the left edge, a background to the right edge.
const PROMPT_BAR = '#5eead4'
const PROMPT_BACKGROUND = '#3a2f7a'
// Fixed, not the theme's: a light theme's dark text would not read on the background.
const PROMPT_COLOR = '#ffffff'

export const register: Register = (on, options) => {
  const hasLinks = options.links === true

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    // Summaries and rewritten rows keep the engine's own drawing.
    if (e.props.isSummary) {
      return next(e)
    }

    const { Box, Text, Markdown, Link } = $.ui.resolve(e)
    const ctx = hasLinks ? { home: await $.env.get('HOME'), cwd: await $.session.cwd() } : undefined
    const blocks = splitBlocks(e.props.text)
    const available = (e.viewport?.columns ?? 100) - 4

    // A piece of text, wrapped in a link (underlined) when it carries an href.
    const isLink = (href: string | undefined): href is string => hasLinks && href !== undefined
    const linked = (text: string, href: string | undefined) =>
      isLink(href) ? <Link href={href}>{text}</Link> : text

    const spans = (text: string) =>
      (ctx === undefined ? splitSpans(text) : linkify(splitSpans(text), ctx)).map((span, j) =>
        span.kind === 'code' ? (
          <Text key={`s${j}`} bold={span.bold} underline={isLink(span.href)} color={CODE_COLOR} backgroundColor={CODE_BACKGROUND}>
            {linked(` ${span.text} `, span.href)}
          </Text>
        ) : (
          <Text key={`s${j}`} bold={span.bold} underline={isLink(span.href)}>
            {linked(span.text, span.href)}
          </Text>
        ),
      )

    const body = (
      <Box flexDirection="column" flexGrow={1}>
        {blocks.map((block, i) => {
          switch (block.kind) {
            case 'heading':
              return block.level === 1 ? (
                <Box key={`b${i}`}>
                  <Text bold color={H1_COLOR} backgroundColor={H1_BACKGROUND}>
                    {` ${splitSpans(block.text).map(span => span.text).join('')} `}
                  </Text>
                </Box>
              ) : (
                <Text key={`b${i}`} bold color={HEADING_COLOR}>
                  {`${'#'.repeat(block.level)} `}
                  {splitSpans(block.text).map((span, j) =>
                    span.kind === 'code' ? (
                      <Text key={`h${j}`} color={CODE_COLOR} backgroundColor={CODE_BACKGROUND}>
                        {` ${span.text} `}
                      </Text>
                    ) : (
                      span.text
                    ),
                  )}
                </Text>
              )
            case 'item':
              return (
                <Box key={`b${i}`}>
                  <Box paddingLeft={block.indent} flexShrink={0}>
                    <Text>{/^[-*+]$/.test(block.marker) ? '• ' : `${block.marker} `}</Text>
                  </Box>
                  <Box flexGrow={1}>
                    <Text>{spans(block.text)}</Text>
                  </Box>
                </Box>
              )
            case 'table':
              // Off the terminal (desktop, VS Code, phones) text is set in a proportional face,
              // so the │ and ─── drawn here cannot line up; the surface's own table can.
              if (e.surface !== 'terminal') return <Markdown key={`b${i}`} text={block.source} />
              return (
                <Box key={`b${i}`} flexDirection="column">
                  {layoutTable(block.rows, available, ctx).map((line, l) => (
                    <Text key={`l${l}`}>
                      {line.map((piece, p) =>
                        piece.kind === 'code' ? (
                          <Text key={`p${p}`} bold={piece.bold} underline={isLink(piece.href)} color={CODE_COLOR} backgroundColor={CODE_BACKGROUND}>
                            {linked(piece.text, piece.href)}
                          </Text>
                        ) : (
                          <Text key={`p${p}`} bold={piece.bold} color={piece.rule === true ? ROW_RULE_COLOR : undefined} underline={isLink(piece.href)}>
                            {linked(piece.text, piece.href)}
                          </Text>
                        ),
                      )}
                    </Text>
                  ))}
                </Box>
              )
            case 'blank':
              return <Text key={`b${i}`}> </Text>
            case 'markdown':
              return <Markdown key={`b${i}`} text={block.text} />
            case 'plain':
              return <Text key={`b${i}`}>{spans(block.text)}</Text>
          }
        })}
      </Box>
    )

    // Seen in use: the engine's opening bullet is not drawn around a plugin's tree, so redraw it.
    return e.props.isFirstOfReply ? (
      <Box>
        <Box flexShrink={0}>
          <Text>● </Text>
        </Box>
        {body}
      </Box>
    ) : (
      body
    )
  })

  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    // composer: typed here; bridge: sent from Remote Control. Every other origin is not the person's own words.
    const isOwn = e.props.origin.kind === 'composer' || e.props.origin.kind === 'bridge'
    if (e.surface !== 'terminal' || !isOwn) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    // The bar is a filled Box, not a glyph: block characters differ between terminals and fonts.
    return (
      <Box width="100%">
        <Box width={1} flexShrink={0} backgroundColor={PROMPT_BAR} />
        <Box flexGrow={1} paddingX={1} backgroundColor={PROMPT_BACKGROUND}>
          <Text color={PROMPT_COLOR}>{e.props.text}</Text>
        </Box>
      </Box>
    )
  })
}
